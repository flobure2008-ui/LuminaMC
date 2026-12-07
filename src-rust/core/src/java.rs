use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// Finds Java executables without executing them or changing user data.
pub fn discover_java_candidates(
    java_home: Option<&Path>,
    paths: impl IntoIterator<Item = PathBuf>,
) -> Vec<PathBuf> {
    let executable = if cfg!(windows) { "java.exe" } else { "java" };
    let mut candidates = Vec::new();
    if let Some(home) = java_home {
        candidates.push(home.join("bin").join(executable));
    }
    candidates.extend(
        paths
            .into_iter()
            .map(|directory| directory.join(executable)),
    );
    let mut seen = HashSet::new();
    candidates
        .into_iter()
        .filter_map(|path| {
            let canonical = std::fs::canonicalize(path).ok()?;
            if !canonical.is_file() || !seen.insert(canonical.clone()) {
                return None;
            }
            Some(canonical)
        })
        .collect()
}

pub fn discover_java_from_environment() -> Vec<PathBuf> {
    let home = std::env::var_os("JAVA_HOME").map(PathBuf::from);
    let path_entries = std::env::var_os("PATH")
        .map(|value| std::env::split_paths(&value).collect::<Vec<_>>())
        .unwrap_or_default();
    discover_java_candidates(home.as_deref(), path_entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn discovers_and_deduplicates_existing_java_candidates() {
        let root = std::env::temp_dir().join(format!(
            "lumina-java-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let bin = root.join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let java = bin.join(if cfg!(windows) { "java.exe" } else { "java" });
        std::fs::write(&java, b"fixture").unwrap();
        let found = discover_java_candidates(Some(&root), [bin.clone(), root.join("missing")]);
        assert_eq!(found, vec![java.canonicalize().unwrap()]);
        std::fs::remove_dir_all(root).unwrap();
    }
}
