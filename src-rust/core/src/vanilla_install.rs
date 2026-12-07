use std::collections::{HashMap, HashSet};
use std::fs::OpenOptions;
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha1::{Digest as _, Sha1};
use sha2::Sha256;
use url::Url;
use zip::ZipArchive;

use crate::instances::{InstanceSummary, scan_instances_readonly};
use crate::paths::{
    is_regular_non_symlink_dir, is_regular_non_symlink_file, resolve_safe_cache_path,
    validate_instance_key, validate_public_version, validate_safe_rel_path,
};

pub const MOJANG_MANIFEST_URL: &str =
    "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
pub const MOJANG_LIBRARIES_BASE_URL: &str = "https://libraries.minecraft.net/";
pub const ASSETS_BASE_URL: &str = "https://resources.download.minecraft.net/";

pub const APPROVED_VANILLA_HOSTS: &[&str] = &[
    "piston-meta.mojang.com",
    "piston-data.mojang.com",
    "launchermeta.mojang.com",
    "launcher.mojang.com",
    "libraries.minecraft.net",
    "resources.download.minecraft.net",
];

pub const MAX_METADATA_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_BINARY_BYTES: u64 = 256 * 1024 * 1024;
pub const MAX_NATIVE_EXTRACTED_BYTES: u64 = 192 * 1024 * 1024;
pub const MAX_NATIVE_DLL_COUNT: usize = 512;
const MAX_REDIRECT_HOPS: usize = 4;
const STREAM_CHUNK_BYTES: usize = 16 * 1024;

static PART_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VanillaErrorKind {
    Canceled,
    UntrustedSource,
    UnsafePath,
    InvalidMetadata,
    NotFound,
    Network,
    ChecksumMismatch,
    SizeMismatch,
    UnsupportedLoader,
    Filesystem,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VanillaError {
    pub kind: VanillaErrorKind,
    pub message: String,
}

impl VanillaError {
    pub fn new(kind: VanillaErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }

    pub fn is_retryable_network(&self) -> bool {
        self.kind == VanillaErrorKind::Network
    }
}

impl std::fmt::Display for VanillaError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for VanillaError {}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HashDigest {
    Sha1(String),
    Sha256(String),
}

impl HashDigest {
    pub fn parse_sha1(raw: &str) -> Option<Self> {
        let lower = raw.trim().to_ascii_lowercase();
        if lower.len() == 40 && lower.bytes().all(|b| b.is_ascii_hexdigit()) {
            Some(Self::Sha1(lower))
        } else {
            None
        }
    }

    pub fn parse_sha256(raw: &str) -> Option<Self> {
        let lower = raw.trim().to_ascii_lowercase();
        if lower.len() == 64 && lower.bytes().all(|b| b.is_ascii_hexdigit()) {
            Some(Self::Sha256(lower))
        } else {
            None
        }
    }

    pub fn matches_bytes(&self, bytes: &[u8]) -> bool {
        match self {
            Self::Sha1(expected) => hex_encode(&Sha1::digest(bytes)) == *expected,
            Self::Sha256(expected) => hex_encode(&Sha256::digest(bytes)) == *expected,
        }
    }
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

enum StreamingHasher {
    Sha1(Sha1),
    Sha256(Sha256),
}

impl StreamingHasher {
    fn for_digest(expected: &HashDigest) -> Self {
        match expected {
            HashDigest::Sha1(_) => Self::Sha1(Sha1::new()),
            HashDigest::Sha256(_) => Self::Sha256(Sha256::new()),
        }
    }

    fn update(&mut self, chunk: &[u8]) {
        match self {
            Self::Sha1(hasher) => hasher.update(chunk),
            Self::Sha256(hasher) => hasher.update(chunk),
        }
    }

    fn finalize_matches(self, expected: &HashDigest) -> bool {
        match (self, expected) {
            (Self::Sha1(hasher), HashDigest::Sha1(want)) => hex_encode(&hasher.finalize()) == *want,
            (Self::Sha256(hasher), HashDigest::Sha256(want)) => {
                hex_encode(&hasher.finalize()) == *want
            }
            _ => false,
        }
    }
}

/// Validate that `raw` is an HTTPS URL pointing exclusively to an approved Mojang host
/// without embedded credentials or custom ports.
pub fn validate_approved_https_url(raw: &str) -> Result<Url, VanillaError> {
    let url = Url::parse(raw.trim()).map_err(|_| {
        VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            format!("Invalid download URL: {raw}"),
        )
    })?;

    if url.scheme() != "https" {
        return Err(VanillaError::new(
            VanillaErrorKind::UntrustedSource,
            format!("Rejected non-HTTPS URL scheme: {}", url.scheme()),
        ));
    }

    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return Err(VanillaError::new(
            VanillaErrorKind::UntrustedSource,
            "Rejected URL containing credentials or non-standard port.",
        ));
    }

    let Some(host) = url.host_str().map(str::to_ascii_lowercase) else {
        return Err(VanillaError::new(
            VanillaErrorKind::UntrustedSource,
            "Rejected URL with missing host.",
        ));
    };

    if !APPROVED_VANILLA_HOSTS.contains(&host.as_str()) {
        return Err(VanillaError::new(
            VanillaErrorKind::UntrustedSource,
            format!("Rejected unapproved download host: {host}"),
        ));
    }

    Ok(url)
}

pub struct TransportResponse {
    pub status: u16,
    pub location: Option<String>,
    pub content_length: Option<u64>,
    pub body: Box<dyn Read + Send>,
}

/// Abstract HTTP transport so production code uses `ureq` with TLS + manual redirects
/// while tests can deterministically exercise redirects, retries, corrupt streams, and cancellation.
pub trait HttpTransport: Send + Sync {
    fn get(&self, url: &str) -> Result<TransportResponse, VanillaError>;
}

pub struct UreqTransport {
    agent: ureq::Agent,
}

impl Default for UreqTransport {
    fn default() -> Self {
        Self::new()
    }
}

impl UreqTransport {
    pub fn new() -> Self {
        let config = ureq::Agent::config_builder()
            .https_only(true)
            .max_redirects(0)
            .max_redirects_will_error(false)
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(20)))
            .timeout_per_call(Some(Duration::from_secs(120)))
            .build();
        Self {
            agent: config.into(),
        }
    }
}

impl HttpTransport for UreqTransport {
    fn get(&self, url: &str) -> Result<TransportResponse, VanillaError> {
        let response = self
            .agent
            .get(url)
            .header("User-Agent", "LuminaMC-Rust/0.1")
            .call()
            .map_err(|err| {
                VanillaError::new(
                    VanillaErrorKind::Network,
                    format!("HTTPS request failed: {err}"),
                )
            })?;

        let status = response.status().as_u16();
        let location = response
            .headers()
            .get("location")
            .and_then(|value| value.to_str().ok())
            .map(ToOwned::to_owned);
        let content_length = response
            .headers()
            .get("content-length")
            .and_then(|value| value.to_str().ok())
            .and_then(|text| text.trim().parse::<u64>().ok());

        let reader = response.into_body().into_reader();
        Ok(TransportResponse {
            status,
            location,
            content_length,
            body: Box::new(reader),
        })
    }
}

fn check_canceled(cancel: &AtomicBool) -> Result<(), VanillaError> {
    if cancel.load(Ordering::Relaxed) {
        Err(VanillaError::new(
            VanillaErrorKind::Canceled,
            "Operation canceled by user.",
        ))
    } else {
        Ok(())
    }
}

fn fetch_with_safe_redirects(
    transport: &dyn HttpTransport,
    initial_url: &str,
    cancel: &AtomicBool,
) -> Result<TransportResponse, VanillaError> {
    let mut current = validate_approved_https_url(initial_url)?;

    for _hop in 0..=MAX_REDIRECT_HOPS {
        check_canceled(cancel)?;
        let response = transport.get(current.as_str())?;
        if matches!(response.status, 301 | 302 | 303 | 307 | 308) {
            let Some(location) = response.location.as_deref() else {
                return Err(VanillaError::new(
                    VanillaErrorKind::Network,
                    "Redirect response missing Location header.",
                ));
            };
            let next = current.join(location).map_err(|_| {
                VanillaError::new(
                    VanillaErrorKind::InvalidMetadata,
                    "Malformed redirect Location header.",
                )
            })?;
            current = validate_approved_https_url(next.as_str())?;
            continue;
        }

        if response.status == 404 {
            return Err(VanillaError::new(
                VanillaErrorKind::NotFound,
                format!("Official resource not found (HTTP 404): {current}"),
            ));
        }

        if !(200..300).contains(&response.status) {
            return Err(VanillaError::new(
                VanillaErrorKind::Network,
                format!(
                    "Official server returned HTTP {} for {current}",
                    response.status
                ),
            ));
        }

        return Ok(response);
    }

    Err(VanillaError::new(
        VanillaErrorKind::Network,
        "Too many redirects from official source.",
    ))
}

fn fetch_bounded_bytes(
    transport: &dyn HttpTransport,
    url: &str,
    expected: Option<&HashDigest>,
    expected_size: Option<u64>,
    limit: u64,
    cancel: &AtomicBool,
) -> Result<Vec<u8>, VanillaError> {
    let mut response = fetch_with_safe_redirects(transport, url, cancel)?;
    if let Some(declared) = response.content_length
        && declared > limit
    {
        return Err(VanillaError::new(
            VanillaErrorKind::SizeMismatch,
            "Metadata response exceeds maximum allowed size.",
        ));
    }

    let mut out = Vec::new();
    let mut buf = [0u8; STREAM_CHUNK_BYTES];
    loop {
        check_canceled(cancel)?;
        let read = response.body.read(&mut buf).map_err(|err| {
            if cancel.load(Ordering::Relaxed) {
                VanillaError::new(VanillaErrorKind::Canceled, "Operation canceled by user.")
            } else {
                VanillaError::new(
                    VanillaErrorKind::Network,
                    format!("Stream read error: {err}"),
                )
            }
        })?;
        if read == 0 {
            break;
        }
        let next_len = out.len() as u64 + read as u64;
        if next_len > limit || expected_size.is_some_and(|want| next_len > want) {
            return Err(VanillaError::new(
                VanillaErrorKind::SizeMismatch,
                "Downloaded metadata exceeded expected byte limit.",
            ));
        }
        out.extend_from_slice(&buf[..read]);
    }

    check_canceled(cancel)?;

    if out.is_empty() || expected_size.is_some_and(|want| out.len() as u64 != want) {
        return Err(VanillaError::new(
            VanillaErrorKind::SizeMismatch,
            "Downloaded metadata size did not match manifest.",
        ));
    }

    if let Some(digest) = expected
        && !digest.matches_bytes(&out)
    {
        return Err(VanillaError::new(
            VanillaErrorKind::ChecksumMismatch,
            format!("Checksum mismatch for metadata {url}."),
        ));
    }

    Ok(out)
}

fn fetch_bounded_bytes_with_retry(
    transport: &dyn HttpTransport,
    url: &str,
    expected: Option<&HashDigest>,
    expected_size: Option<u64>,
    limit: u64,
    cancel: &AtomicBool,
) -> Result<Vec<u8>, VanillaError> {
    match fetch_bounded_bytes(transport, url, expected, expected_size, limit, cancel) {
        Ok(bytes) => Ok(bytes),
        Err(err) if err.is_retryable_network() && !cancel.load(Ordering::Relaxed) => {
            fetch_bounded_bytes(transport, url, expected, expected_size, limit, cancel)
        }
        Err(err) => Err(err),
    }
}

/// Ensures temporary `.part` files are always deleted on error or cancellation.
struct PartFileGuard {
    path: PathBuf,
    active: bool,
}

impl PartFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, active: true }
    }

    fn defuse(mut self) {
        self.active = false;
    }
}

impl Drop for PartFileGuard {
    fn drop(&mut self) {
        if self.active {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

fn make_part_path(target: &Path) -> PathBuf {
    let seq = PART_SEQ.fetch_add(1, Ordering::Relaxed);
    let file_name = target
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".to_string());
    target.with_file_name(format!(".{file_name}.part-{}-{seq}", std::process::id()))
}

fn file_matches_digest(
    path: &Path,
    expected: &HashDigest,
    expected_size: Option<u64>,
    cancel: &AtomicBool,
) -> Result<bool, VanillaError> {
    let meta = match std::fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(err) => {
            return Err(VanillaError::new(
                VanillaErrorKind::Filesystem,
                format!("Failed to inspect file {}: {err}", path.display()),
            ));
        }
    };
    if meta.file_type().is_symlink() || !meta.file_type().is_file() {
        return Err(VanillaError::new(
            VanillaErrorKind::UnsafePath,
            format!("Refused symlink or non-file target {}", path.display()),
        ));
    }
    if expected_size.is_some_and(|want| meta.len() != want) {
        return Ok(false);
    }

    let mut file = std::fs::File::open(path).map_err(|err| {
        VanillaError::new(
            VanillaErrorKind::Filesystem,
            format!("Failed to open {}: {err}", path.display()),
        )
    })?;
    let mut hasher = StreamingHasher::for_digest(expected);
    let mut buf = [0u8; STREAM_CHUNK_BYTES];
    loop {
        check_canceled(cancel)?;
        let read = file.read(&mut buf).map_err(|err| {
            VanillaError::new(
                VanillaErrorKind::Filesystem,
                format!("Failed to read {}: {err}", path.display()),
            )
        })?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    Ok(hasher.finalize_matches(expected))
}

fn publish_verified_bytes(
    root: &Path,
    rel: &str,
    bytes: &[u8],
    cancel: &AtomicBool,
) -> Result<bool, VanillaError> {
    check_canceled(cancel)?;
    let target = resolve_safe_cache_path(root, rel, true)
        .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;

    if is_regular_non_symlink_file(&target)
        && let Ok(existing) = std::fs::read(&target)
        && existing == bytes
    {
        return Ok(false);
    }

    let part_path = make_part_path(&target);
    let guard = PartFileGuard::new(part_path.clone());

    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&part_path)
        .map_err(|err| {
            VanillaError::new(
                VanillaErrorKind::Filesystem,
                format!("Failed to create temporary file: {err}"),
            )
        })?;
    file.write_all(bytes).map_err(|err| {
        VanillaError::new(
            VanillaErrorKind::Filesystem,
            format!("Failed to write temporary file: {err}"),
        )
    })?;
    file.flush().map_err(|err| {
        VanillaError::new(
            VanillaErrorKind::Filesystem,
            format!("Failed to flush temporary file: {err}"),
        )
    })?;
    drop(file);

    check_canceled(cancel)?;
    resolve_safe_cache_path(root, rel, false)
        .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;

    std::fs::rename(&part_path, &target).map_err(|err| {
        VanillaError::new(
            VanillaErrorKind::Filesystem,
            format!(
                "Failed to publish verified file {}: {err}",
                target.display()
            ),
        )
    })?;
    guard.defuse();
    Ok(true)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum FileOutcome {
    AlreadyValid,
    Repaired,
}

#[allow(clippy::too_many_arguments)]
fn download_verified_binary(
    root: &Path,
    rel: &str,
    url: &str,
    expected: &HashDigest,
    expected_size: Option<u64>,
    transport: &dyn HttpTransport,
    cancel: &AtomicBool,
    on_bytes: &dyn Fn(u64),
) -> Result<FileOutcome, VanillaError> {
    let target = resolve_safe_cache_path(root, rel, false)
        .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;

    if file_matches_digest(&target, expected, expected_size, cancel)? {
        return Ok(FileOutcome::AlreadyValid);
    }

    let target = resolve_safe_cache_path(root, rel, true)
        .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;
    let part_path = make_part_path(&target);
    let guard = PartFileGuard::new(part_path.clone());

    let mut response = fetch_with_safe_redirects(transport, url, cancel)?;
    if let Some(declared) = response.content_length {
        if declared > MAX_BINARY_BYTES {
            return Err(VanillaError::new(
                VanillaErrorKind::SizeMismatch,
                format!("File exceeds max binary limit ({rel})."),
            ));
        }
        if let Some(want) = expected_size
            && declared != want
        {
            return Err(VanillaError::new(
                VanillaErrorKind::SizeMismatch,
                format!("Declared size mismatch for {rel}."),
            ));
        }
    }

    let mut part_file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&part_path)
        .map_err(|err| {
            VanillaError::new(
                VanillaErrorKind::Filesystem,
                format!("Failed to create temp file for {rel}: {err}"),
            )
        })?;

    let mut hasher = StreamingHasher::for_digest(expected);
    let mut written: u64 = 0;
    let mut buf = [0u8; STREAM_CHUNK_BYTES];
    loop {
        check_canceled(cancel)?;
        let read = response.body.read(&mut buf).map_err(|err| {
            if cancel.load(Ordering::Relaxed) {
                VanillaError::new(VanillaErrorKind::Canceled, "Operation canceled by user.")
            } else {
                VanillaError::new(
                    VanillaErrorKind::Network,
                    format!("Network stream interrupted for {rel}: {err}"),
                )
            }
        })?;
        if read == 0 {
            break;
        }
        written += read as u64;
        if written > MAX_BINARY_BYTES || expected_size.is_some_and(|want| written > want) {
            return Err(VanillaError::new(
                VanillaErrorKind::SizeMismatch,
                format!("Downloaded size exceeded expected limit for {rel}."),
            ));
        }
        hasher.update(&buf[..read]);
        part_file.write_all(&buf[..read]).map_err(|err| {
            VanillaError::new(
                VanillaErrorKind::Filesystem,
                format!("Disk write error for {rel}: {err}"),
            )
        })?;
        on_bytes(read as u64);
    }

    part_file.flush().map_err(|err| {
        VanillaError::new(
            VanillaErrorKind::Filesystem,
            format!("Disk flush error for {rel}: {err}"),
        )
    })?;
    drop(part_file);

    check_canceled(cancel)?;

    if written == 0 || expected_size.is_some_and(|want| written != want) {
        return Err(VanillaError::new(
            VanillaErrorKind::SizeMismatch,
            format!("Incomplete download for {rel}."),
        ));
    }

    if !hasher.finalize_matches(expected) {
        return Err(VanillaError::new(
            VanillaErrorKind::ChecksumMismatch,
            format!("Checksum verification failed for {rel}."),
        ));
    }

    resolve_safe_cache_path(root, rel, false)
        .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;

    std::fs::rename(&part_path, &target).map_err(|err| {
        VanillaError::new(
            VanillaErrorKind::Filesystem,
            format!("Failed to publish verified file {rel}: {err}"),
        )
    })?;
    guard.defuse();
    Ok(FileOutcome::Repaired)
}

#[allow(clippy::too_many_arguments)]
fn download_verified_binary_with_retry(
    root: &Path,
    rel: &str,
    url: &str,
    expected: &HashDigest,
    expected_size: Option<u64>,
    transport: &dyn HttpTransport,
    cancel: &AtomicBool,
    on_bytes: &dyn Fn(u64),
) -> Result<FileOutcome, VanillaError> {
    match download_verified_binary(
        root,
        rel,
        url,
        expected,
        expected_size,
        transport,
        cancel,
        on_bytes,
    ) {
        Ok(outcome) => Ok(outcome),
        Err(err) if err.is_retryable_network() && !cancel.load(Ordering::Relaxed) => {
            download_verified_binary(
                root,
                rel,
                url,
                expected,
                expected_size,
                transport,
                cancel,
                on_bytes,
            )
        }
        Err(err) => Err(err),
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MojangVersionEntry {
    pub id: String,
    pub version_type: String,
    pub release_time: String,
    pub url: String,
    pub sha1: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawVersionManifest {
    #[serde(default)]
    versions: Vec<RawManifestVersion>,
}

#[derive(Debug, Deserialize)]
struct RawManifestVersion {
    #[serde(default)]
    id: String,
    #[serde(rename = "type", default)]
    version_type: String,
    #[serde(rename = "releaseTime", default)]
    release_time: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    sha1: Option<String>,
}

/// Fetch and validate Mojang's official `version_manifest_v2.json`.
pub fn fetch_version_catalog(
    transport: &dyn HttpTransport,
    cancel: &AtomicBool,
) -> Result<Vec<MojangVersionEntry>, VanillaError> {
    let bytes = fetch_bounded_bytes_with_retry(
        transport,
        MOJANG_MANIFEST_URL,
        None,
        None,
        MAX_METADATA_BYTES,
        cancel,
    )?;
    let parsed: RawVersionManifest = serde_json::from_slice(&bytes).map_err(|_| {
        VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            "Invalid Mojang version manifest JSON.",
        )
    })?;

    let mut out = Vec::with_capacity(parsed.versions.len());
    for entry in parsed.versions {
        if validate_public_version(entry.id.trim()).is_err() || entry.url.trim().is_empty() {
            continue;
        }
        out.push(MojangVersionEntry {
            id: entry.id.trim().to_string(),
            version_type: entry.version_type.trim().to_string(),
            release_time: entry.release_time.trim().to_string(),
            url: entry.url.trim().to_string(),
            sha1: entry.sha1,
        });
    }
    if out.is_empty() {
        return Err(VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            "Mojang version manifest contained no valid entries.",
        ));
    }
    Ok(out)
}

#[derive(Debug, Deserialize)]
struct RawVersionMetadata {
    #[serde(default)]
    id: String,
    #[serde(default)]
    downloads: Option<RawDownloads>,
    #[serde(rename = "assetIndex", default)]
    asset_index: Option<RawAssetIndexRef>,
    #[serde(default)]
    libraries: Vec<RawLibrary>,
}

#[derive(Debug, Deserialize)]
struct RawDownloads {
    #[serde(default)]
    client: Option<RawDownloadArtifact>,
}

#[derive(Clone, Debug, Deserialize)]
struct RawDownloadArtifact {
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    sha1: Option<String>,
    #[serde(default)]
    sha256: Option<String>,
    #[serde(default)]
    size: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct RawAssetIndexRef {
    #[serde(default)]
    id: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    sha1: Option<String>,
    #[serde(default)]
    sha256: Option<String>,
    #[serde(default)]
    size: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct RawAssetIndex {
    #[serde(default)]
    objects: Option<HashMap<String, RawAssetObject>>,
}

#[derive(Debug, Deserialize)]
struct RawAssetObject {
    #[serde(default)]
    hash: String,
    #[serde(default)]
    size: Option<u64>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct RawLibrary {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub rules: Option<Vec<RawRule>>,
    #[serde(default)]
    downloads: Option<RawLibraryDownloads>,
    #[serde(default)]
    natives: Option<HashMap<String, String>>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct RawRule {
    #[serde(default)]
    pub action: String,
    #[serde(default)]
    pub os: Option<RawOsRule>,
    #[serde(default)]
    pub features: Option<HashMap<String, bool>>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct RawOsRule {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub arch: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
struct RawLibraryDownloads {
    #[serde(default)]
    artifact: Option<RawDownloadArtifact>,
    #[serde(default)]
    classifiers: Option<HashMap<String, RawDownloadArtifact>>,
}

fn is_rule_list_allowed_on_windows(rules: Option<&[RawRule]>) -> bool {
    let Some(rules) = rules else {
        return true;
    };
    if rules.is_empty() {
        return true;
    }

    let mut allowed = false;
    for rule in rules {
        let mut matches = true;
        if let Some(os) = &rule.os {
            if let Some(name) = os.name.as_deref()
                && name != "windows"
            {
                matches = false;
            }
            if let Some(arch) = os.arch.as_deref()
                && arch != "x64"
                && arch != "amd64"
            {
                matches = false;
            }
        }
        if let Some(features) = &rule.features
            && features.values().any(|&want| want)
        {
            // Default headless launch features are all false.
            matches = false;
        }
        if matches {
            allowed = rule.action == "allow";
        }
    }
    allowed
}

fn maven_coordinate_to_rel_path(coord: &str) -> Option<String> {
    let clean = coord.split('@').next()?;
    let ext = coord
        .split('@')
        .nth(1)
        .filter(|e| !e.is_empty())
        .unwrap_or("jar");
    let parts: Vec<&str> = clean.split(':').collect();
    if parts.len() < 3 {
        return None;
    }
    let group = parts[0].replace('.', "/");
    let artifact = parts[1];
    let version = parts[2];
    if group.is_empty() || artifact.is_empty() || version.is_empty() {
        return None;
    }
    let classifier = parts
        .get(3)
        .filter(|c| !c.is_empty())
        .map(|c| format!("-{c}"))
        .unwrap_or_default();
    Some(format!(
        "{group}/{artifact}/{version}/{artifact}-{version}{classifier}.{ext}"
    ))
}

fn artifact_digest(sha256: Option<&str>, sha1: Option<&str>) -> Option<HashDigest> {
    if let Some(s) = sha256
        && let Some(d) = HashDigest::parse_sha256(s)
    {
        return Some(d);
    }
    if let Some(s) = sha1
        && let Some(d) = HashDigest::parse_sha1(s)
    {
        return Some(d);
    }
    None
}

fn is_non_x64_windows_native(rel: &str) -> bool {
    let lower = rel.to_ascii_lowercase();
    lower.contains("natives-windows-arm64") || lower.contains("natives-windows-x86")
}

#[derive(Clone, Debug)]
struct QueuedFile {
    rel: String,
    url: String,
    expected: HashDigest,
    size: Option<u64>,
    is_native: bool,
}

fn queue_windows_libraries(
    libraries: &[RawLibrary],
    queue: &mut HashMap<String, QueuedFile>,
    conflicts: &mut HashSet<String>,
) -> Result<(), VanillaError> {
    for lib in libraries {
        if !is_rule_list_allowed_on_windows(lib.rules.as_deref()) {
            continue;
        }

        let mut resolved: Vec<(String, RawDownloadArtifact, bool)> = Vec::new();
        if let Some(downloads) = &lib.downloads {
            if let Some(art) = &downloads.artifact
                && let Some(path) = &art.path
            {
                let url = art.url.clone().or_else(|| {
                    let base = lib.url.as_deref().unwrap_or(MOJANG_LIBRARIES_BASE_URL);
                    Some(format!("{}/{path}", base.trim_end_matches('/')))
                });
                let is_native = path.contains("natives-windows")
                    || lib
                        .name
                        .as_deref()
                        .is_some_and(|n| n.contains(":natives-windows"));
                let mut cloned = art.clone();
                cloned.url = url;
                resolved.push((path.clone(), cloned, is_native));
            }

            if let Some(classifiers) = &downloads.classifiers {
                let win_key = lib
                    .natives
                    .as_ref()
                    .and_then(|n| n.get("windows"))
                    .map(|v| v.replace("${arch}", "64"));
                let candidate = classifiers
                    .get("natives-windows")
                    .or_else(|| classifiers.get("natives-windows-64"))
                    .or_else(|| win_key.as_deref().and_then(|k| classifiers.get(k)));
                if let Some(native_art) = candidate
                    && let Some(path) = &native_art.path
                {
                    resolved.push((path.clone(), native_art.clone(), true));
                }
            }
        } else if let Some(coord) = &lib.name
            && let Some(rel_path) = maven_coordinate_to_rel_path(coord)
        {
            let base = lib
                .url
                .as_deref()
                .unwrap_or(MOJANG_LIBRARIES_BASE_URL)
                .trim_end_matches('/');
            let is_native = rel_path.contains("natives-windows");
            resolved.push((
                rel_path.clone(),
                RawDownloadArtifact {
                    path: Some(rel_path.clone()),
                    url: Some(format!("{base}/{rel_path}")),
                    sha1: None,
                    sha256: None,
                    size: None,
                },
                is_native,
            ));
        }

        for (raw_rel, art, is_native) in resolved {
            let rel = format!("libraries/{raw_rel}");
            validate_safe_rel_path(&rel)
                .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;
            let Some(url) = art.url.as_deref().filter(|u| !u.trim().is_empty()) else {
                continue;
            };
            validate_approved_https_url(url)?;
            let Some(expected) = artifact_digest(art.sha256.as_deref(), art.sha1.as_deref()) else {
                return Err(VanillaError::new(
                    VanillaErrorKind::InvalidMetadata,
                    format!("Missing official checksum for library {rel}."),
                ));
            };
            let entry = QueuedFile {
                rel: rel.clone(),
                url: url.to_string(),
                expected,
                size: art.size,
                is_native: is_native && !is_non_x64_windows_native(&raw_rel),
            };
            insert_queued_file(queue, conflicts, entry)?;
        }
    }
    Ok(())
}

fn insert_queued_file(
    queue: &mut HashMap<String, QueuedFile>,
    conflicts: &mut HashSet<String>,
    entry: QueuedFile,
) -> Result<(), VanillaError> {
    let key = entry.rel.to_ascii_lowercase();
    if conflicts.contains(&key) {
        return Err(VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            format!("Conflicting metadata checksums for {}.", entry.rel),
        ));
    }
    if let Some(prev) = queue.get(&key) {
        if prev.expected != entry.expected {
            queue.remove(&key);
            conflicts.insert(key);
            return Err(VanillaError::new(
                VanillaErrorKind::InvalidMetadata,
                format!("Conflicting metadata checksums for {}.", entry.rel),
            ));
        }
    } else {
        queue.insert(key, entry);
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InstallStage {
    FetchingManifest,
    VerifyingVersionMetadata,
    VerifyingAssetIndex,
    DownloadingAndRepairingFiles,
    ExtractingNatives,
    FinalizingInstance,
    Completed,
}

impl InstallStage {
    pub fn label(self) -> &'static str {
        match self {
            Self::FetchingManifest => "Fetching Mojang version manifest",
            Self::VerifyingVersionMetadata => "Verifying version metadata",
            Self::VerifyingAssetIndex => "Verifying asset index",
            Self::DownloadingAndRepairingFiles => "Downloading & verifying Vanilla files",
            Self::ExtractingNatives => "Extracting & verifying Windows natives",
            Self::FinalizingInstance => "Updating instance metadata",
            Self::Completed => "Completed",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InstallProgress {
    pub stage: InstallStage,
    pub message: String,
    pub completed: usize,
    pub total: usize,
    pub verified: usize,
    pub repaired: usize,
    pub failed: usize,
    pub bytes_downloaded: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VanillaInstallOptions {
    pub instance_dir: PathBuf,
    pub mc_version: String,
    pub concurrency: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VanillaInstallReport {
    pub mc_version: String,
    pub verified: usize,
    pub repaired: usize,
    pub natives_extracted: usize,
    pub bytes_downloaded: u64,
}

/// Create a brand-new Vanilla instance directory under `instances_root` with validated metadata.
pub fn create_vanilla_instance(
    instances_root: &Path,
    display_name: &str,
    mc_version: &str,
    min_ram_mb: u32,
    max_ram_mb: u32,
) -> Result<InstanceSummary, VanillaError> {
    let valid_ver = validate_public_version(mc_version.trim()).map_err(|_| {
        VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            format!("Invalid Minecraft version: {mc_version}"),
        )
    })?;

    let clean_name = display_name
        .chars()
        .filter(|ch| !ch.is_control() || *ch == ' ')
        .collect::<String>()
        .trim()
        .to_string();
    let final_name = if clean_name.is_empty() {
        format!("Vanilla {valid_ver}")
    } else {
        clean_name.chars().take(80).collect()
    };

    std::fs::create_dir_all(instances_root).map_err(|err| {
        VanillaError::new(
            VanillaErrorKind::Filesystem,
            format!("Failed to prepare Rust instances directory: {err}"),
        )
    })?;

    let base_slug = slugify_instance_id(&final_name, valid_ver);
    let mut candidate_id = base_slug.clone();
    let mut suffix = 2u32;
    while instances_root.join(&candidate_id).exists() {
        candidate_id = format!("{base_slug}-{suffix}");
        suffix += 1;
    }

    validate_instance_key(&candidate_id).map_err(|_| {
        VanillaError::new(
            VanillaErrorKind::UnsafePath,
            "Could not build a safe instance identifier.",
        )
    })?;

    let instance_dir = instances_root.join(&candidate_id);
    std::fs::create_dir(&instance_dir).map_err(|err| {
        VanillaError::new(
            VanillaErrorKind::Filesystem,
            format!("Failed to create instance directory: {err}"),
        )
    })?;

    let min_ram = min_ram_mb.clamp(512, 65_536);
    let max_ram = max_ram_mb.clamp(min_ram, 65_536);
    let now = unix_timestamp_string();

    let meta = InstanceJsonMetadata {
        id: candidate_id.clone(),
        name: final_name,
        mc_version: valid_ver.to_string(),
        loader: "vanilla".to_string(),
        loader_version: String::new(),
        icon: "cube".to_string(),
        accent_color: "#10b981".to_string(),
        description: format!("Official Vanilla Minecraft {valid_ver} profile."),
        min_ram_mb: min_ram,
        max_ram_mb: max_ram,
        jvm_args: "-XX:+UseG1GC".to_string(),
        width: 1280,
        height: 720,
        fullscreen: false,
        java_path: String::new(),
        playtime_minutes: 0,
        last_played: None,
        created_at: Some(now),
        installed: Some(false),
        installed_signature: None,
        installed_at: None,
    };

    let bytes = serde_json::to_vec_pretty(&meta).map_err(|err| {
        VanillaError::new(
            VanillaErrorKind::Filesystem,
            format!("Failed to serialize instance metadata: {err}"),
        )
    })?;
    publish_verified_bytes(
        &instance_dir,
        "instance.json",
        &bytes,
        &AtomicBool::new(false),
    )?;

    let scan = scan_instances_readonly(instances_root);
    scan.instances
        .into_iter()
        .find(|inst| inst.id == candidate_id)
        .ok_or_else(|| {
            VanillaError::new(
                VanillaErrorKind::Filesystem,
                "Created instance metadata could not be read back.",
            )
        })
}

fn slugify_instance_id(name: &str, version: &str) -> String {
    let mut slug = String::new();
    let mut last_dash = false;
    for ch in name.to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch);
            last_dash = false;
        } else if !last_dash && !slug.is_empty() {
            slug.push('-');
            last_dash = true;
        }
    }
    let trimmed = slug.trim_matches('-').to_string();
    let base = if trimmed.is_empty() {
        format!("vanilla-{}", version.replace('.', "-"))
    } else {
        trimmed
    };
    let capped: String = base.chars().take(64).collect();
    if validate_instance_key(&capped).is_ok() {
        capped
    } else {
        format!("instance-{}", version.replace('.', "-"))
    }
}

fn unix_timestamp_string() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{secs}")
}

#[derive(Debug, Serialize, Deserialize)]
struct InstanceJsonMetadata {
    id: String,
    name: String,
    #[serde(rename = "mcVersion")]
    mc_version: String,
    #[serde(default)]
    loader: String,
    #[serde(rename = "loaderVersion", default)]
    loader_version: String,
    #[serde(default)]
    icon: String,
    #[serde(rename = "accentColor", default)]
    accent_color: String,
    #[serde(default)]
    description: String,
    #[serde(rename = "minRamMb", default)]
    min_ram_mb: u32,
    #[serde(rename = "maxRamMb", default)]
    max_ram_mb: u32,
    #[serde(rename = "jvmArgs", default)]
    jvm_args: String,
    #[serde(default = "default_width")]
    width: u32,
    #[serde(default = "default_height")]
    height: u32,
    #[serde(default)]
    fullscreen: bool,
    #[serde(rename = "javaPath", default)]
    java_path: String,
    #[serde(rename = "playtimeMinutes", default)]
    playtime_minutes: u32,
    #[serde(rename = "lastPlayed", default)]
    last_played: Option<String>,
    #[serde(rename = "createdAt", default)]
    created_at: Option<String>,
    #[serde(default)]
    installed: Option<bool>,
    #[serde(rename = "installedSignature", default)]
    installed_signature: Option<String>,
    #[serde(rename = "installedAt", default)]
    installed_at: Option<String>,
}

fn default_width() -> u32 {
    1280
}
fn default_height() -> u32 {
    720
}

fn mark_instance_installed_safely(
    instance_dir: &Path,
    mc_version: &str,
    cancel: &AtomicBool,
) -> Result<(), VanillaError> {
    let meta_path = resolve_safe_cache_path(instance_dir, "instance.json", false)
        .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;
    if !is_regular_non_symlink_file(&meta_path) {
        return Err(VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            "instance.json is missing or not a regular file.",
        ));
    }

    let raw_bytes = std::fs::read(&meta_path).map_err(|err| {
        VanillaError::new(
            VanillaErrorKind::Filesystem,
            format!("Failed to read instance.json: {err}"),
        )
    })?;
    let mut doc: serde_json::Value = serde_json::from_slice(&raw_bytes).map_err(|_| {
        VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            "Malformed instance.json metadata.",
        )
    })?;
    let Some(obj) = doc.as_object_mut() else {
        return Err(VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            "instance.json root must be a JSON object.",
        ));
    };

    obj.insert("installed".to_string(), serde_json::Value::Bool(true));
    obj.insert(
        "installedSignature".to_string(),
        serde_json::Value::String(format!("{mc_version}:vanilla:")),
    );
    obj.insert(
        "installedAt".to_string(),
        serde_json::Value::String(unix_timestamp_string()),
    );

    let updated = serde_json::to_vec_pretty(&doc).map_err(|err| {
        VanillaError::new(
            VanillaErrorKind::Filesystem,
            format!("Failed to serialize instance.json: {err}"),
        )
    })?;
    publish_verified_bytes(instance_dir, "instance.json", &updated, cancel)?;
    Ok(())
}

/// Verify, install, or repair Vanilla Minecraft files inside `options.instance_dir`.
///
/// Only touches Vanilla files (`versions/`, `libraries/`, `assets/`, `natives/`, and `instance.json`
/// readiness fields). Never modifies `saves/`, `mods/`, `resourcepacks/`, `shaderpacks/`,
/// `datapacks/`, `screenshots/`, `config/`, or legacy `LuminaData/config.json`.
pub fn install_or_repair_vanilla(
    options: &VanillaInstallOptions,
    transport: &dyn HttpTransport,
    cancel: &AtomicBool,
    on_progress: &(dyn Fn(InstallProgress) + Send + Sync),
) -> Result<VanillaInstallReport, VanillaError> {
    check_canceled(cancel)?;

    let mc_version = validate_public_version(options.mc_version.trim())
        .map_err(|_| {
            VanillaError::new(
                VanillaErrorKind::InvalidMetadata,
                format!("Invalid Vanilla Minecraft version: {}", options.mc_version),
            )
        })?
        .to_string();

    if !is_regular_non_symlink_dir(&options.instance_dir) {
        return Err(VanillaError::new(
            VanillaErrorKind::UnsafePath,
            "Target instance directory is missing or is a symlink.",
        ));
    }

    // Refuse to alter non-vanilla instances in this Vanilla-only slice.
    let meta_path = resolve_safe_cache_path(&options.instance_dir, "instance.json", false)
        .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;
    if is_regular_non_symlink_file(&meta_path) {
        let bytes = std::fs::read(&meta_path).map_err(|err| {
            VanillaError::new(
                VanillaErrorKind::Filesystem,
                format!("Failed to read instance.json: {err}"),
            )
        })?;
        let parsed: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| {
            VanillaError::new(
                VanillaErrorKind::InvalidMetadata,
                "Existing instance.json is invalid JSON.",
            )
        })?;
        let loader = parsed
            .get("loader")
            .and_then(|v| v.as_str())
            .unwrap_or("vanilla")
            .trim()
            .to_ascii_lowercase();
        if !loader.is_empty() && loader != "vanilla" {
            return Err(VanillaError::new(
                VanillaErrorKind::UnsupportedLoader,
                format!(
                    "Instance uses loader '{loader}'. Modloader install/repair is not migrated yet."
                ),
            ));
        }
    }

    let total_bytes = Arc::new(AtomicU64::new(0));
    let mut verified_count: usize = 0;
    let mut repaired_count: usize = 0;

    let emit = |stage: InstallStage,
                message: String,
                completed: usize,
                total: usize,
                verified: usize,
                repaired: usize,
                failed: usize| {
        on_progress(InstallProgress {
            stage,
            message,
            completed,
            total,
            verified,
            repaired,
            failed,
            bytes_downloaded: total_bytes.load(Ordering::Relaxed),
        });
    };

    emit(
        InstallStage::FetchingManifest,
        format!("Fetching Mojang manifest for Minecraft {mc_version}..."),
        0,
        0,
        0,
        0,
        0,
    );

    let catalog = fetch_version_catalog(transport, cancel)?;
    let version_entry = catalog
        .into_iter()
        .find(|entry| entry.id == mc_version)
        .ok_or_else(|| {
            VanillaError::new(
                VanillaErrorKind::NotFound,
                format!("Minecraft version '{mc_version}' not found in Mojang manifest."),
            )
        })?;

    emit(
        InstallStage::VerifyingVersionMetadata,
        format!("Verifying version metadata for {mc_version}..."),
        0,
        0,
        verified_count,
        repaired_count,
        0,
    );

    let version_digest = version_entry
        .sha1
        .as_deref()
        .and_then(HashDigest::parse_sha1)
        .ok_or_else(|| {
            VanillaError::new(
                VanillaErrorKind::InvalidMetadata,
                "Mojang version manifest entry is missing SHA-1 digest.",
            )
        })?;
    let version_bytes = fetch_bounded_bytes_with_retry(
        transport,
        &version_entry.url,
        Some(&version_digest),
        None,
        MAX_METADATA_BYTES,
        cancel,
    )?;
    total_bytes.fetch_add(version_bytes.len() as u64, Ordering::Relaxed);

    let version_meta: RawVersionMetadata =
        serde_json::from_slice(&version_bytes).map_err(|_| {
            VanillaError::new(
                VanillaErrorKind::InvalidMetadata,
                "Invalid Mojang version metadata JSON.",
            )
        })?;
    if version_meta.id != mc_version {
        return Err(VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            "Version metadata ID did not match selected Minecraft version.",
        ));
    }

    let version_rel = format!("versions/{mc_version}/{mc_version}.json");
    if publish_verified_bytes(&options.instance_dir, &version_rel, &version_bytes, cancel)? {
        repaired_count += 1;
    } else {
        verified_count += 1;
    }

    let mut queue: HashMap<String, QueuedFile> = HashMap::new();
    let mut conflicts: HashSet<String> = HashSet::new();

    // Queue official client JAR
    let client_art = version_meta
        .downloads
        .and_then(|d| d.client)
        .ok_or_else(|| {
            VanillaError::new(
                VanillaErrorKind::InvalidMetadata,
                "Version metadata missing client JAR download.",
            )
        })?;
    let client_url = client_art
        .url
        .as_deref()
        .filter(|u| !u.trim().is_empty())
        .ok_or_else(|| {
            VanillaError::new(
                VanillaErrorKind::InvalidMetadata,
                "Client JAR download missing URL.",
            )
        })?;
    validate_approved_https_url(client_url)?;
    let client_digest = artifact_digest(client_art.sha256.as_deref(), client_art.sha1.as_deref())
        .ok_or_else(|| {
        VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            "Client JAR download missing checksum.",
        )
    })?;
    let client_rel = format!("versions/{mc_version}/{mc_version}.jar");
    insert_queued_file(
        &mut queue,
        &mut conflicts,
        QueuedFile {
            rel: client_rel,
            url: client_url.to_string(),
            expected: client_digest,
            size: client_art.size,
            is_native: false,
        },
    )?;

    // Queue Windows x64 libraries & natives
    queue_windows_libraries(&version_meta.libraries, &mut queue, &mut conflicts)?;

    // Verify Asset Index & queue asset objects
    emit(
        InstallStage::VerifyingAssetIndex,
        "Verifying official asset index...".to_string(),
        0,
        0,
        verified_count,
        repaired_count,
        0,
    );

    let asset_index_ref = version_meta.asset_index.ok_or_else(|| {
        VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            "Version metadata missing assetIndex.",
        )
    })?;
    validate_public_version(asset_index_ref.id.trim()).map_err(|_| {
        VanillaError::new(VanillaErrorKind::InvalidMetadata, "Invalid assetIndex ID.")
    })?;
    let index_digest = artifact_digest(
        asset_index_ref.sha256.as_deref(),
        asset_index_ref.sha1.as_deref(),
    )
    .ok_or_else(|| {
        VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            "Asset index entry missing checksum.",
        )
    })?;
    let index_bytes = fetch_bounded_bytes_with_retry(
        transport,
        &asset_index_ref.url,
        Some(&index_digest),
        asset_index_ref.size,
        MAX_METADATA_BYTES,
        cancel,
    )?;
    total_bytes.fetch_add(index_bytes.len() as u64, Ordering::Relaxed);

    let index_rel = format!("assets/indexes/{}.json", asset_index_ref.id.trim());
    if publish_verified_bytes(&options.instance_dir, &index_rel, &index_bytes, cancel)? {
        repaired_count += 1;
    } else {
        verified_count += 1;
    }

    let asset_index: RawAssetIndex = serde_json::from_slice(&index_bytes).map_err(|_| {
        VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            "Invalid asset index JSON.",
        )
    })?;
    let objects = asset_index.objects.ok_or_else(|| {
        VanillaError::new(
            VanillaErrorKind::InvalidMetadata,
            "Asset index JSON missing objects map.",
        )
    })?;
    for object in objects.into_values() {
        let Some(digest) = HashDigest::parse_sha1(&object.hash) else {
            return Err(VanillaError::new(
                VanillaErrorKind::InvalidMetadata,
                "Asset object contains invalid SHA-1 hash.",
            ));
        };
        let hash_hex = match &digest {
            HashDigest::Sha1(h) => h.clone(),
            HashDigest::Sha256(h) => h.clone(),
        };
        let prefix = &hash_hex[..2];
        let rel = format!("assets/objects/{prefix}/{hash_hex}");
        validate_safe_rel_path(&rel)
            .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;
        insert_queued_file(
            &mut queue,
            &mut conflicts,
            QueuedFile {
                rel,
                url: format!("{ASSETS_BASE_URL}{prefix}/{hash_hex}"),
                expected: digest,
                size: object.size,
                is_native: false,
            },
        )?;
    }

    // Download & repair queued files in parallel worker pool
    let mut entries: Vec<QueuedFile> = queue.into_values().collect();
    entries.sort_by(|a, b| a.rel.cmp(&b.rel));
    let total_files = entries.len();
    let workers = options.concurrency.clamp(1, 8).min(total_files.max(1));

    emit(
        InstallStage::DownloadingAndRepairingFiles,
        format!("Verifying {total_files} Vanilla files..."),
        0,
        total_files,
        verified_count,
        repaired_count,
        0,
    );

    let cursor = AtomicUsize::new(0);
    let completed = AtomicUsize::new(0);
    let verified_atomic = AtomicUsize::new(verified_count);
    let repaired_atomic = AtomicUsize::new(repaired_count);
    let first_error: Mutex<Option<VanillaError>> = Mutex::new(None);
    let native_archives: Mutex<Vec<QueuedFile>> = Mutex::new(Vec::new());

    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    if cancel.load(Ordering::Relaxed)
                        || first_error.lock().is_ok_and(|guard| guard.is_some())
                    {
                        break;
                    }
                    let idx = cursor.fetch_add(1, Ordering::Relaxed);
                    let Some(entry) = entries.get(idx) else {
                        break;
                    };

                    let bytes_cb = |n: u64| {
                        total_bytes.fetch_add(n, Ordering::Relaxed);
                    };

                    match download_verified_binary_with_retry(
                        &options.instance_dir,
                        &entry.rel,
                        &entry.url,
                        &entry.expected,
                        entry.size,
                        transport,
                        cancel,
                        &bytes_cb,
                    ) {
                        Ok(outcome) => {
                            match outcome {
                                FileOutcome::AlreadyValid => {
                                    verified_atomic.fetch_add(1, Ordering::Relaxed);
                                }
                                FileOutcome::Repaired => {
                                    repaired_atomic.fetch_add(1, Ordering::Relaxed);
                                }
                            }
                            if entry.is_native
                                && let Ok(mut list) = native_archives.lock()
                            {
                                list.push(entry.clone());
                            }
                        }
                        Err(err) => {
                            if let Ok(mut guard) = first_error.lock()
                                && guard.is_none()
                            {
                                *guard = Some(err);
                            }
                            break;
                        }
                    }

                    let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                    if done == total_files || done.is_multiple_of(8) {
                        on_progress(InstallProgress {
                            stage: InstallStage::DownloadingAndRepairingFiles,
                            message: format!("Checked {done}/{total_files} Vanilla files..."),
                            completed: done,
                            total: total_files,
                            verified: verified_atomic.load(Ordering::Relaxed),
                            repaired: repaired_atomic.load(Ordering::Relaxed),
                            failed: 0,
                            bytes_downloaded: total_bytes.load(Ordering::Relaxed),
                        });
                    }
                }
            });
        }
    });

    check_canceled(cancel)?;
    if let Ok(mut guard) = first_error.lock()
        && let Some(err) = guard.take()
    {
        return Err(err);
    }

    verified_count = verified_atomic.load(Ordering::Relaxed);
    repaired_count = repaired_atomic.load(Ordering::Relaxed);

    // Extract & verify Windows x64 DLL natives
    let natives = native_archives.into_inner().unwrap_or_default();
    let mut natives_extracted = 0usize;

    if !natives.is_empty() {
        emit(
            InstallStage::ExtractingNatives,
            "Verifying and extracting Windows x64 natives...".to_string(),
            0,
            natives.len(),
            verified_count,
            repaired_count,
            0,
        );
        let (nat_verified, nat_repaired, nat_total) =
            extract_verified_windows_natives(&options.instance_dir, &mc_version, &natives, cancel)?;
        verified_count += nat_verified;
        repaired_count += nat_repaired;
        natives_extracted = nat_total;
    }

    // Finalize instance.json metadata safely without touching user directories
    emit(
        InstallStage::FinalizingInstance,
        "Updating instance readiness metadata...".to_string(),
        total_files,
        total_files,
        verified_count,
        repaired_count,
        0,
    );
    mark_instance_installed_safely(&options.instance_dir, &mc_version, cancel)?;

    let bytes_downloaded = total_bytes.load(Ordering::Relaxed);
    emit(
        InstallStage::Completed,
        format!(
            "Vanilla {mc_version} ready ({verified_count} verified, {repaired_count} repaired)."
        ),
        total_files,
        total_files,
        verified_count,
        repaired_count,
        0,
    );

    Ok(VanillaInstallReport {
        mc_version,
        verified: verified_count,
        repaired: repaired_count,
        natives_extracted,
        bytes_downloaded,
    })
}

fn extract_verified_windows_natives(
    instance_dir: &Path,
    mc_version: &str,
    native_jars: &[QueuedFile],
    cancel: &AtomicBool,
) -> Result<(usize, usize, usize), VanillaError> {
    let mut dll_map: HashMap<String, (String, Vec<u8>, HashDigest)> = HashMap::new();
    let mut total_dll_bytes: u64 = 0;

    let mut sorted = native_jars.to_vec();
    sorted.sort_by(|a, b| a.rel.cmp(&b.rel));

    for native in sorted {
        check_canceled(cancel)?;
        let jar_path = resolve_safe_cache_path(instance_dir, &native.rel, false)
            .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;
        let meta = std::fs::symlink_metadata(&jar_path).map_err(|err| {
            VanillaError::new(
                VanillaErrorKind::Filesystem,
                format!("Native archive missing {}: {err}", native.rel),
            )
        })?;
        if meta.len() > MAX_BINARY_BYTES {
            return Err(VanillaError::new(
                VanillaErrorKind::SizeMismatch,
                format!("Native archive exceeds size cap: {}", native.rel),
            ));
        }

        let jar_bytes = std::fs::read(&jar_path).map_err(|err| {
            VanillaError::new(
                VanillaErrorKind::Filesystem,
                format!("Failed to read native archive {}: {err}", native.rel),
            )
        })?;
        if !native.expected.matches_bytes(&jar_bytes) {
            return Err(VanillaError::new(
                VanillaErrorKind::ChecksumMismatch,
                format!("Native archive failed checksum: {}", native.rel),
            ));
        }

        let mut archive = ZipArchive::new(Cursor::new(jar_bytes)).map_err(|_| {
            VanillaError::new(
                VanillaErrorKind::InvalidMetadata,
                format!("Corrupt native archive ZIP: {}", native.rel),
            )
        })?;

        for idx in 0..archive.len() {
            check_canceled(cancel)?;
            let mut member = archive.by_index(idx).map_err(|_| {
                VanillaError::new(
                    VanillaErrorKind::InvalidMetadata,
                    "Failed to read native archive entry.",
                )
            })?;
            if member.is_dir() {
                continue;
            }
            let entry_name = member
                .name()
                .map_err(|_| {
                    VanillaError::new(
                        VanillaErrorKind::InvalidMetadata,
                        "Invalid native archive entry name.",
                    )
                })?
                .replace('\\', "/");
            if !entry_name.to_ascii_lowercase().ends_with(".dll") {
                continue;
            }
            let basename = entry_name.rsplit('/').next().unwrap_or("");
            validate_safe_rel_path(basename)
                .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;

            if member.size() > MAX_NATIVE_EXTRACTED_BYTES {
                return Err(VanillaError::new(
                    VanillaErrorKind::SizeMismatch,
                    format!("Native DLL {basename} exceeds size limit."),
                ));
            }
            total_dll_bytes += member.size();
            if total_dll_bytes > MAX_NATIVE_EXTRACTED_BYTES || dll_map.len() >= MAX_NATIVE_DLL_COUNT
            {
                return Err(VanillaError::new(
                    VanillaErrorKind::SizeMismatch,
                    "Extracted natives exceeded safety limits.",
                ));
            }

            let mut dll_bytes = Vec::with_capacity(member.size() as usize);
            member.read_to_end(&mut dll_bytes).map_err(|_| {
                VanillaError::new(
                    VanillaErrorKind::InvalidMetadata,
                    format!("Failed to decompress native DLL {basename}."),
                )
            })?;

            let digest = HashDigest::Sha256(hex_encode(&Sha256::digest(&dll_bytes)));
            let key = basename.to_ascii_lowercase();
            if let Some((_, _, existing_digest)) = dll_map.get(&key) {
                if existing_digest != &digest {
                    return Err(VanillaError::new(
                        VanillaErrorKind::InvalidMetadata,
                        format!("Conflicting DLL digests across native archives: {basename}"),
                    ));
                }
            } else {
                dll_map.insert(key, (basename.to_string(), dll_bytes, digest));
            }
        }
    }

    let mut verified = 0usize;
    let mut repaired = 0usize;
    let total_dlls = dll_map.len();

    for (name, bytes, digest) in dll_map.into_values() {
        for dir_prefix in [
            format!("natives/{mc_version}"),
            format!("natives/{mc_version}/java"),
        ] {
            let rel = format!("{dir_prefix}/{name}");
            let target = resolve_safe_cache_path(instance_dir, &rel, false)
                .map_err(|code| VanillaError::new(VanillaErrorKind::UnsafePath, code))?;
            if file_matches_digest(&target, &digest, Some(bytes.len() as u64), cancel)? {
                verified += 1;
            } else {
                if publish_verified_bytes(instance_dir, &rel, &bytes, cancel)? {
                    repaired += 1;
                } else {
                    verified += 1;
                }
            }
        }
    }

    Ok((verified, repaired, total_dlls))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use zip::write::SimpleFileOptions;

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(1);

    struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        fn new(prefix: &str) -> Self {
            let unique = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "luminamc-vanilla-{prefix}-{}-{unique}",
                std::process::id()
            ));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn sha1_hex(bytes: &[u8]) -> String {
        hex_encode(&Sha1::digest(bytes))
    }

    fn make_zip_with_dll(dll_name: &str, dll_bytes: &[u8]) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut buf);
            writer
                .start_file(dll_name, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(dll_bytes).unwrap();
            writer.finish().unwrap();
        }
        buf.into_inner()
    }

    type HandlerFn = Box<dyn Fn() -> Result<TransportResponse, VanillaError> + Send + Sync>;

    struct MockTransport {
        routes: Mutex<HashMap<String, VecDeque<HandlerFn>>>,
    }

    impl MockTransport {
        fn new() -> Self {
            Self {
                routes: Mutex::new(HashMap::new()),
            }
        }

        fn push_ok(&self, url: &str, bytes: Vec<u8>) {
            let len = bytes.len() as u64;
            self.push_handler(
                url,
                Box::new(move || {
                    Ok(TransportResponse {
                        status: 200,
                        location: None,
                        content_length: Some(len),
                        body: Box::new(Cursor::new(bytes.clone())),
                    })
                }),
            );
        }

        fn push_handler(&self, url: &str, handler: HandlerFn) {
            self.routes
                .lock()
                .unwrap()
                .entry(url.to_string())
                .or_default()
                .push_back(handler);
        }
    }

    impl HttpTransport for MockTransport {
        fn get(&self, url: &str) -> Result<TransportResponse, VanillaError> {
            let handler = {
                let mut map = self.routes.lock().unwrap();
                let queue = map.get_mut(url).ok_or_else(|| {
                    VanillaError::new(
                        VanillaErrorKind::NotFound,
                        format!("No mock route for {url}"),
                    )
                })?;
                if queue.len() > 1 {
                    queue.pop_front().unwrap()
                } else {
                    // Reuse last response if only 1 remains? Better: pop if multiple, else call
                    // We keep single static responses repeatable for retries/re-checks by cloning?
                    // Actually, pop if >1, else peek & call.
                    return queue[0]();
                }
            };
            handler()
        }
    }

    struct FixtureSet {
        version: &'static str,
        client_bytes: Vec<u8>,
        dll_bytes: Vec<u8>,
        asset_bytes: Vec<u8>,
        asset_hash: String,
    }

    fn build_mock_mojang_fixture(transport: &MockTransport) -> FixtureSet {
        let version = "1.21.4";
        let client_bytes = b"mock-minecraft-client-jar".to_vec();
        let lib_bytes = b"mock-gson-library-jar".to_vec();
        let dll_bytes = b"MZ-mock-lwjgl-x64-dll".to_vec();
        let native_jar_bytes = make_zip_with_dll("lwjgl.dll", &dll_bytes);
        let asset_bytes = b"mock-asset-sound-ogg".to_vec();
        let asset_hash = sha1_hex(&asset_bytes);

        let client_url = format!("https://piston-data.mojang.com/v1/objects/client-{version}.jar");
        let lib_rel = "com/google/code/gson/gson/2.11.0/gson-2.11.0.jar";
        let lib_url = format!("https://libraries.minecraft.net/{lib_rel}");
        let native_rel = "org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar";
        let native_url = format!("https://libraries.minecraft.net/{native_rel}");
        let arm_rel = "org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows-arm64.jar";
        let arm_url = format!("https://libraries.minecraft.net/{arm_rel}");
        let asset_index_url = "https://piston-meta.mojang.com/v1/packages/asset-index-19.json";
        let asset_url = format!(
            "https://resources.download.minecraft.net/{}/{}",
            &asset_hash[..2],
            asset_hash
        );

        let asset_index_json = serde_json::json!({
            "objects": {
                "minecraft/sounds/click.ogg": {
                    "hash": asset_hash,
                    "size": asset_bytes.len()
                }
            }
        })
        .to_string()
        .into_bytes();

        let version_json = serde_json::json!({
            "id": version,
            "downloads": {
                "client": {
                    "url": client_url,
                    "sha1": sha1_hex(&client_bytes),
                    "size": client_bytes.len()
                }
            },
            "assetIndex": {
                "id": "19",
                "url": asset_index_url,
                "sha1": sha1_hex(&asset_index_json),
                "size": asset_index_json.len()
            },
            "libraries": [
                {
                    "name": "com.google.code.gson:gson:2.11.0",
                    "downloads": {
                        "artifact": {
                            "path": lib_rel,
                            "url": lib_url,
                            "sha1": sha1_hex(&lib_bytes),
                            "size": lib_bytes.len()
                        }
                    }
                },
                {
                    "name": "org.lwjgl:lwjgl:3.3.3:natives-windows",
                    "rules": [{ "action": "allow", "os": { "name": "windows" } }],
                    "downloads": {
                        "artifact": {
                            "path": native_rel,
                            "url": native_url,
                            "sha1": sha1_hex(&native_jar_bytes),
                            "size": native_jar_bytes.len()
                        }
                    }
                },
                {
                    "name": "org.lwjgl:lwjgl:3.3.3:natives-windows-arm64",
                    "rules": [{ "action": "allow", "os": { "name": "windows", "arch": "arm64" } }],
                    "downloads": {
                        "artifact": {
                            "path": arm_rel,
                            "url": arm_url,
                            "sha1": sha1_hex(b"arm64-ignored"),
                            "size": 13
                        }
                    }
                }
            ]
        })
        .to_string()
        .into_bytes();

        let version_url = format!("https://piston-meta.mojang.com/v1/packages/{version}.json");
        let manifest_json = serde_json::json!({
            "versions": [
                {
                    "id": version,
                    "type": "release",
                    "releaseTime": "2024-12-03T10:00:00+00:00",
                    "url": version_url,
                    "sha1": sha1_hex(&version_json)
                }
            ]
        })
        .to_string()
        .into_bytes();

        transport.push_ok(MOJANG_MANIFEST_URL, manifest_json);
        transport.push_ok(&version_url, version_json);
        transport.push_ok(asset_index_url, asset_index_json);
        transport.push_ok(&client_url, client_bytes.clone());
        transport.push_ok(&lib_url, lib_bytes.clone());
        transport.push_ok(&native_url, native_jar_bytes.clone());
        transport.push_ok(&asset_url, asset_bytes.clone());

        FixtureSet {
            version,
            client_bytes,
            dll_bytes,
            asset_bytes,
            asset_hash,
        }
    }

    #[test]
    fn rejects_unapproved_hosts_http_downgrades_and_unsafe_redirects() {
        assert!(
            validate_approved_https_url(
                "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json"
            )
            .is_ok()
        );
        assert!(validate_approved_https_url("http://piston-meta.mojang.com/file").is_err());
        assert!(validate_approved_https_url("https://evil.example.com/file").is_err());
        assert!(
            validate_approved_https_url("https://user:pass@piston-meta.mojang.com/file").is_err()
        );
        assert!(validate_approved_https_url("https://piston-meta.mojang.com:8443/file").is_err());

        let transport = MockTransport::new();
        transport.push_handler(
            MOJANG_MANIFEST_URL,
            Box::new(|| {
                Ok(TransportResponse {
                    status: 302,
                    location: Some("https://untrusted.example.org/payload.json".to_string()),
                    content_length: None,
                    body: Box::new(Cursor::new(Vec::new())),
                })
            }),
        );
        let cancel = AtomicBool::new(false);
        let err = fetch_version_catalog(&transport, &cancel).unwrap_err();
        assert_eq!(err.kind, VanillaErrorKind::UntrustedSource);
    }

    #[test]
    fn installs_and_repairs_vanilla_while_preserving_user_content() {
        let temp = TempDirGuard::new("install-repair");
        let instances_root = temp.0.join("instances");
        let created =
            create_vanilla_instance(&instances_root, "Survival Test", "1.21.4", 2048, 4096)
                .unwrap();
        let inst_dir = created.instance_dir;

        // Seed user content that repair MUST leave completely untouched
        let save_file = inst_dir.join("saves").join("MyWorld").join("level.dat");
        let mod_file = inst_dir.join("mods").join("example.jar");
        let rp_file = inst_dir.join("resourcepacks").join("pack.zip");
        let shot_file = inst_dir.join("screenshots").join("2026.png");
        let cfg_file = inst_dir.join("config").join("options.txt");
        for (path, content) in [
            (&save_file, b"world-save-bytes".as_slice()),
            (&mod_file, b"user-mod-bytes".as_slice()),
            (&rp_file, b"user-pack-bytes".as_slice()),
            (&shot_file, b"png-bytes".as_slice()),
            (&cfg_file, b"fov:90".as_slice()),
        ] {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, content).unwrap();
        }

        let transport = MockTransport::new();
        let fixture = build_mock_mojang_fixture(&transport);
        let cancel = AtomicBool::new(false);

        let report = install_or_repair_vanilla(
            &VanillaInstallOptions {
                instance_dir: inst_dir.clone(),
                mc_version: fixture.version.to_string(),
                concurrency: 2,
            },
            &transport,
            &cancel,
            &|_| {},
        )
        .unwrap();

        assert!(report.repaired >= 6);
        assert_eq!(report.natives_extracted, 1);
        assert_eq!(
            std::fs::read(inst_dir.join("versions/1.21.4/1.21.4.jar")).unwrap(),
            fixture.client_bytes
        );
        assert_eq!(
            std::fs::read(inst_dir.join("natives/1.21.4/lwjgl.dll")).unwrap(),
            fixture.dll_bytes
        );
        assert_eq!(
            std::fs::read(inst_dir.join("natives/1.21.4/java/lwjgl.dll")).unwrap(),
            fixture.dll_bytes
        );
        assert!(
            !inst_dir
                .join("libraries/org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows-arm64.jar")
                .exists()
        );

        // Second pass on intact files verifies everything without re-downloading
        let verify_report = install_or_repair_vanilla(
            &VanillaInstallOptions {
                instance_dir: inst_dir.clone(),
                mc_version: fixture.version.to_string(),
                concurrency: 2,
            },
            &transport,
            &cancel,
            &|_| {},
        )
        .unwrap();
        assert_eq!(verify_report.repaired, 0);
        assert!(verify_report.verified >= 6);

        // Corrupt client JAR and delete asset object, then repair
        let client_path = inst_dir.join("versions/1.21.4/1.21.4.jar");
        let asset_path = inst_dir.join(format!(
            "assets/objects/{}/{}",
            &fixture.asset_hash[..2],
            fixture.asset_hash
        ));
        std::fs::write(&client_path, b"corrupted-client").unwrap();
        std::fs::remove_file(&asset_path).unwrap();

        let repair_report = install_or_repair_vanilla(
            &VanillaInstallOptions {
                instance_dir: inst_dir.clone(),
                mc_version: fixture.version.to_string(),
                concurrency: 2,
            },
            &transport,
            &cancel,
            &|_| {},
        )
        .unwrap();
        assert_eq!(repair_report.repaired, 2);
        assert_eq!(std::fs::read(&client_path).unwrap(), fixture.client_bytes);
        assert_eq!(std::fs::read(&asset_path).unwrap(), fixture.asset_bytes);

        // User content remained 100% untouched across install + repair
        assert_eq!(std::fs::read(&save_file).unwrap(), b"world-save-bytes");
        assert_eq!(std::fs::read(&mod_file).unwrap(), b"user-mod-bytes");
        assert_eq!(std::fs::read(&rp_file).unwrap(), b"user-pack-bytes");
        assert_eq!(std::fs::read(&shot_file).unwrap(), b"png-bytes");
        assert_eq!(std::fs::read(&cfg_file).unwrap(), b"fov:90");
    }

    #[test]
    fn checksum_mismatch_preserves_existing_file_and_cleans_part_files() {
        let temp = TempDirGuard::new("checksum-fail");
        let target_rel = "versions/1.21.4/1.21.4.jar";
        let target_path = temp.0.join(target_rel);
        std::fs::create_dir_all(target_path.parent().unwrap()).unwrap();
        std::fs::write(&target_path, b"previous-valid-jar").unwrap();

        let expected = HashDigest::parse_sha1(&sha1_hex(b"expected-official-jar")).unwrap();
        let transport = MockTransport::new();
        transport.push_ok(
            "https://piston-data.mojang.com/bad.jar",
            b"tampered-jar-bytes".to_vec(),
        );
        let cancel = AtomicBool::new(false);

        let err = download_verified_binary_with_retry(
            &temp.0,
            target_rel,
            "https://piston-data.mojang.com/bad.jar",
            &expected,
            None,
            &transport,
            &cancel,
            &|_| {},
        )
        .unwrap_err();
        assert_eq!(err.kind, VanillaErrorKind::ChecksumMismatch);
        assert_eq!(std::fs::read(&target_path).unwrap(), b"previous-valid-jar");

        let leftover_parts: Vec<_> = std::fs::read_dir(target_path.parent().unwrap())
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().contains(".part-"))
            .collect();
        assert!(leftover_parts.is_empty());
    }

    #[test]
    fn retries_transient_network_failure_once_and_succeeds() {
        let temp = TempDirGuard::new("retry-ok");
        let payload = b"official-library-bytes".to_vec();
        let digest = HashDigest::parse_sha1(&sha1_hex(&payload)).unwrap();
        let url = "https://libraries.minecraft.net/com/example/lib/1.0/lib-1.0.jar";

        let transport = MockTransport::new();
        transport.push_handler(
            url,
            Box::new(|| {
                Err(VanillaError::new(
                    VanillaErrorKind::Network,
                    "Simulated transient TCP reset",
                ))
            }),
        );
        transport.push_ok(url, payload.clone());

        let cancel = AtomicBool::new(false);
        let outcome = download_verified_binary_with_retry(
            &temp.0,
            "libraries/com/example/lib/1.0/lib-1.0.jar",
            url,
            &digest,
            Some(payload.len() as u64),
            &transport,
            &cancel,
            &|_| {},
        )
        .unwrap();
        assert_eq!(outcome, FileOutcome::Repaired);
        assert_eq!(
            std::fs::read(temp.0.join("libraries/com/example/lib/1.0/lib-1.0.jar")).unwrap(),
            payload
        );
    }

    struct CancelingReader {
        cancel: Arc<AtomicBool>,
        sent_first_chunk: bool,
    }

    impl Read for CancelingReader {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            if !self.sent_first_chunk {
                self.sent_first_chunk = true;
                let data = b"partial-stream-chunk";
                let n = data.len().min(buf.len());
                buf[..n].copy_from_slice(&data[..n]);
                self.cancel.store(true, Ordering::Relaxed);
                return Ok(n);
            }
            Ok(0)
        }
    }

    struct CancelTransport {
        cancel: Arc<AtomicBool>,
    }

    impl HttpTransport for CancelTransport {
        fn get(&self, _url: &str) -> Result<TransportResponse, VanillaError> {
            Ok(TransportResponse {
                status: 200,
                location: None,
                content_length: None,
                body: Box::new(CancelingReader {
                    cancel: Arc::clone(&self.cancel),
                    sent_first_chunk: false,
                }),
            })
        }
    }

    #[test]
    fn cancellation_mid_stream_cleans_up_part_files_without_publishing() {
        let temp = TempDirGuard::new("cancel-stream");
        let cancel = Arc::new(AtomicBool::new(false));
        let transport = CancelTransport {
            cancel: Arc::clone(&cancel),
        };
        let digest = HashDigest::parse_sha1(&sha1_hex(b"complete-file")).unwrap();
        let rel = "versions/1.21.4/1.21.4.jar";

        let err = download_verified_binary_with_retry(
            &temp.0,
            rel,
            "https://piston-data.mojang.com/1.21.4.jar",
            &digest,
            None,
            &transport,
            &cancel,
            &|_| {},
        )
        .unwrap_err();
        assert_eq!(err.kind, VanillaErrorKind::Canceled);
        assert!(!temp.0.join(rel).exists());

        let leftover_parts: Vec<_> = std::fs::read_dir(temp.0.join("versions/1.21.4"))
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().contains(".part-"))
            .collect();
        assert!(leftover_parts.is_empty());
    }

    #[test]
    fn rejects_traversal_paths_in_library_metadata() {
        let mut queue = HashMap::new();
        let mut conflicts = HashSet::new();
        let lib = RawLibrary {
            name: Some("evil:pkg:1.0".to_string()),
            url: None,
            rules: None,
            downloads: Some(RawLibraryDownloads {
                artifact: Some(RawDownloadArtifact {
                    path: Some("../../outside.jar".to_string()),
                    url: Some("https://libraries.minecraft.net/evil.jar".to_string()),
                    sha1: Some(sha1_hex(b"x")),
                    sha256: None,
                    size: Some(1),
                }),
                classifiers: None,
            }),
            natives: None,
        };
        let err = queue_windows_libraries(&[lib], &mut queue, &mut conflicts).unwrap_err();
        assert_eq!(err.kind, VanillaErrorKind::UnsafePath);
    }
}
