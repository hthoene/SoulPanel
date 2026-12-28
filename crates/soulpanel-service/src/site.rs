//! The files of the website, all in memory: those put into the program when it was built, or those
//! of a folder.

use std::collections::{BTreeSet, HashMap};
use std::io::{self, Read};
use std::path::Path;

use flate2::Compression;
use flate2::read::GzEncoder;
use hyper::body::Bytes;
use ring::digest;

/// Name with the main version in front, contents.
type Files = [(&'static str, &'static [u8])];
const OWN: &Files = &include!(concat!(env!("OUT_DIR"), "/site.rs"));

/// The page of a main version.
const PAGE: &str = "index.html";
/// The page about privacy.
const PRIVACY: &str = "privacy.html";
/// The page that asks for the password, if there is one.
const PASSWORD: &str = "password.html";
/// The place in it for whoever runs the service.
const OPERATOR: &str = "%operator%";
/// What the pages about privacy say only if there is a password, and what they say without one:
/// `%if-password%…%else%…%end%`.
const IF_PASSWORD: [&str; 3] = ["%if-password%", "%else%", "%end%"];
/// What is said there as long as nobody has filled it in.
const UNKNOWN: &str = "Whoever runs this service has not written down yet who they are.";
/// Files below this size are not worth packing.
const PACK_FROM: usize = 512;
/// All files of a folder together. More is no website of ours but the wrong folder.
const MOST: u64 = 64 << 20;

/// A file as it is delivered.
#[derive(Debug, Clone)]
pub struct File {
    /// Its `Content-Type`.
    pub kind: &'static str,
    /// Its contents.
    pub plain: Bytes,
    /// The same, packed with gzip, if that is smaller.
    pub packed: Option<Bytes>,
    /// Changes with the contents.
    pub tag: String,
    /// Whether the name changes with the contents, so that it can be kept for ever.
    pub is_lasting: bool,
}

/// All files, by their path without the first `/`.
#[derive(Debug, Default)]
pub struct Site {
    files: HashMap<String, File>,
    versions: BTreeSet<u8>,
}

fn kind(name: &str) -> &'static str {
    match name.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// The page with one of the two texts wherever it has a choice.
fn chosen(page: &str, has_password: bool) -> String {
    let [begin, other, end] = IF_PASSWORD;
    let mut parts = page.split(begin);
    let mut text = parts.next().unwrap_or_default().to_owned();
    for part in parts {
        let whole = part.split_once(end).and_then(|(choice, after)| {
            let (with, without) = choice.split_once(other)?;
            Some((if has_password { with } else { without }, after))
        });
        // Half a mark is a mistake of whoever has changed the page: nothing gets lost.
        let (kept, after) = whole.unwrap_or((part, ""));
        text += kept;
        text += after;
    }
    text
}

impl Site {
    /// The files in the program.
    pub fn own() -> io::Result<Self> {
        let mut site = Self::default();
        for (name, contents) in OWN {
            site.add(name, Bytes::from_static(contents))?;
        }
        Ok(site)
    }

    /// The files of a folder. It has a folder for each main version.
    pub fn folder(folder: &Path) -> io::Result<Self> {
        let mut site = Self::default();
        let mut folders = vec![folder.to_owned()];
        let mut left = MOST;
        while let Some(next) = folders.pop() {
            for entry in std::fs::read_dir(next)? {
                let entry = entry?;
                let path = entry.path();
                if entry.file_type()?.is_dir() {
                    folders.push(path);
                    continue;
                }
                let size = entry.metadata()?.len();
                left = left
                    .checked_sub(size)
                    .ok_or_else(|| io::Error::other("more than 64 MB are no website"))?;
                let name = path.strip_prefix(folder).map_err(io::Error::other)?;
                let name = name.to_string_lossy().replace('\\', "/");
                site.add(&name, std::fs::read(&path)?.into())?;
            }
        }
        Ok(site)
    }

    /// Adds a file.
    pub fn add(&mut self, name: &str, plain: Bytes) -> io::Result<()> {
        let mut packed = Vec::new();
        if plain.len() >= PACK_FROM {
            GzEncoder::new(&plain[..], Compression::best()).read_to_end(&mut packed)?;
        }
        let is_smaller = !packed.is_empty() && packed.len() < plain.len() / 10 * 9;
        let digest = digest::digest(&digest::SHA256, &plain);
        let tag = digest.as_ref()[..8]
            .iter()
            .fold(String::new(), |tag, byte| tag + &format!("{byte:02x}"));
        if let Some((version, PAGE)) = name.split_once('/')
            && let Ok(version) = version.parse()
        {
            self.versions.insert(version);
        }
        let kind = kind(name);
        let file = File {
            kind,
            plain,
            packed: is_smaller.then(|| Bytes::from(packed)),
            tag,
            is_lasting: !kind.starts_with("text/html"),
        };
        self.files.insert(name.to_owned(), file);
        Ok(())
    }

    /// Writes into the pages about privacy who runs the service, and whether it has a password.
    pub fn introduce(&mut self, operator: &str, has_password: bool) -> io::Result<()> {
        let operator = operator
            .trim()
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;");
        let pages: Vec<_> = self
            .files
            .iter()
            .filter(|(name, _)| {
                name.rsplit_once('/')
                    .is_some_and(|(_, file)| file == PRIVACY)
            })
            .map(|(name, file)| (name.clone(), file.plain.clone()))
            .collect();
        for (name, plain) in pages {
            let who = if operator.is_empty() {
                UNKNOWN
            } else {
                &operator
            };
            // The operator comes last, so that nothing in it counts as one of our marks.
            let page = chosen(&String::from_utf8_lossy(&plain), has_password);
            let page = page.replace(OPERATOR, who);
            self.add(&name, page.into())?;
        }
        Ok(())
    }

    /// The file at this path, such as `1/main.js`; `1/` is the page of the main version 1.
    pub fn get(&self, path: &str) -> Option<&File> {
        if path.ends_with('/') {
            self.files.get(&format!("{path}{PAGE}"))
        } else {
            self.files.get(path)
        }
    }

    /// The page that asks for the password, of this main version.
    pub fn password_page(&self, version: &str) -> Option<&File> {
        self.files.get(&format!("{version}/{PASSWORD}"))
    }

    /// Whether everybody may have this file, also without the password: the page that asks for it, the
    /// one about privacy, and what these two need.
    pub fn is_open(&self, path: &str) -> bool {
        let Some((version, name)) = path.split_once('/') else {
            return false;
        };
        let names = |page: &str| {
            let page = self.files.get(&format!("{version}/{page}"));
            page.is_some_and(|page| String::from_utf8_lossy(&page.plain).contains(name))
        };
        let is_page = [PRIVACY, PASSWORD].contains(&name);
        is_page
            || self.get(path).is_some_and(|file| {
                // The font is named in the styles.
                file.is_lasting && (file.kind == "font/woff2" || names(PRIVACY) || names(PASSWORD))
            })
    }

    /// The main versions there are.
    pub fn versions(&self) -> &BTreeSet<u8> {
        &self.versions
    }
}
