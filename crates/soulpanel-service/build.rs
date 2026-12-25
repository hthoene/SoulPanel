//! Puts the files of the website into the program. `SITE` names a folder with one folder for each
//! main version, such as `1/`; without it the program says that it has no website.

use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::{env, fs, io};

fn collect(folder: &Path, files: &mut Vec<PathBuf>) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        let path = entry?.path();
        if path.is_dir() {
            collect(&path, files)?;
        } else {
            files.push(path);
        }
    }
    Ok(())
}

fn main() -> io::Result<()> {
    println!("cargo::rerun-if-env-changed=SITE");
    let mut list = String::from("[\n");
    if let Some(site) = env::var_os("SITE") {
        let site = fs::canonicalize(site)?;
        println!("cargo::rerun-if-changed={}", site.display());
        let mut files = Vec::new();
        collect(&site, &mut files)?;
        files.sort();
        for file in files {
            let name = file.strip_prefix(&site).map_err(io::Error::other)?;
            // As texts of Rust, with everything escaped that needs it.
            let (name, file) = (name.to_string_lossy(), file.to_string_lossy());
            writeln!(list, "({name:?}, include_bytes!({file:?})),").map_err(io::Error::other)?;
        }
    }
    list.push(']');
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap_or_default());
    fs::write(out.join("site.rs"), list)
}
