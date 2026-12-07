use napi_derive::napi;
use std::path::Path;

#[napi]
pub fn resolve_contained_path_native(root: String, untrusted_path: String) -> napi::Result<String> {
    luminamc_core::resolve_contained_path(Path::new(&root), &untrusted_path)
        .map(|path| path.to_string_lossy().into_owned())
        .map_err(napi::Error::from_reason)
}
