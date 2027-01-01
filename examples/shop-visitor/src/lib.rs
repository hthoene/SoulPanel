//! Plays a panel for the shops on a real server, whatever language they are written in. Its commands
//! are for the console, and `scripts/trial_shops.py` types them:
//!
//! - `shop-visitor try <plugin> <folder> <file> [<written>]` runs the test kit of `soulkit-api`. The
//!   folder is that of the plugin's data, and the file in it is the one that is edited by hand. What is
//!   said is written down in the last folder.
//! - `shop-visitor both <plugin>` asks version 1.0 of the interface and the draft 0.2 the same.
//! - `shop-visitor hammer <plugin>` raises a price until the server ends, and tells each one that the
//!   plugin calls saved.
//! - `shop-visitor price <plugin>` tells that price.
//! - `shop-visitor move <plugin> <item> <category> <place>` puts an item somewhere else.
#![forbid(unsafe_code)]

use std::fs;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use soulkit_api::panel::testing::Trial;
use soulkit_api::sdk::calls::{Data, PluginApi};
use soulkit_api::sdk::{self, data, info, prelude::*, scheduler};

static JAVA: PluginApi = PluginApi::new("shop-java:panel", (1, 0));
static WASM: PluginApi = PluginApi::new("shop-wasm:panel", (1, 0));
/// The same as a panel from before 1.0 sees them.
static JAVA_DRAFT: PluginApi = PluginApi::new("shop-java:panel", (0, 2));
static WASM_DRAFT: PluginApi = PluginApi::new("shop-wasm:panel", (0, 2));

struct Visitor;

/// Which of the two shops has told a change; only the first one is worth a line.
static HEARD: [AtomicBool; 2] = [AtomicBool::new(false), AtomicBool::new(false)];

fn api(plugin: &str) -> &'static PluginApi {
    if plugin == "shop-java" { &JAVA } else { &WASM }
}

/// Changes the first such number in the file, whether that is YAML or TOML, as somebody with an editor
/// would.
fn edit(file: &Path, path: &str) -> std::io::Result<()> {
    let text = fs::read_to_string(file)?;
    let mut lines: Vec<String> = text.lines().map(str::to_owned).collect();
    let is_it = |line: &&mut String| {
        let rest = line.trim_start().strip_prefix(path);
        rest.is_some_and(|rest| rest.trim_start().starts_with([':', '=']))
    };
    if let Some(line) = lines.iter_mut().find(is_it) {
        let name = line.trim_end_matches(|c: char| c.is_ascii_digit() || c == '.');
        *line = format!("{name}12.5");
    }
    fs::write(file, lines.join("\n") + "\n")
}

fn lock_folder(folder: &Path, is_full: bool) {
    let set = fs::metadata(folder).and_then(|folder_now| {
        let mut may = folder_now.permissions();
        may.set_readonly(is_full);
        fs::set_permissions(folder, may)
    });
    if let Err(error) = set {
        info!("TRIAL {}: {error}", folder.display());
    }
}

fn try_all(plugin: &str, folder: &Path, file: &str, written: Option<&str>) {
    // The shop in the sandbox reads its contents only when it starts, but its settings each time.
    let (page, object, path) = match file {
        "shop.yml" => ("items", Some("bread"), "price"),
        _ => ("shop", None, "tax"),
    };
    let trial = Trial::on_server(plugin)
        // Longer than a shop waits before it writes.
        .settled(|| thread::sleep(Duration::from_millis(1500)))
        .full_disk(|is_full| lock_folder(folder, is_full))
        .by_hand(page, object, path, || {
            if let Err(error) = edit(&folder.join(file), path) {
                info!("TRIAL {file}: {error}");
            }
        })
        .value("category", "food");
    let trial = match written {
        Some(written) => trial.write_down(written, plugin),
        None => trial,
    };
    match catch_unwind(AssertUnwindSafe(|| trial.faults())) {
        Ok(faults) => {
            for fault in &faults {
                info!("TRIAL {plugin} FAULT {fault}");
            }
            info!("TRIAL {plugin} is over with {} faults", faults.len());
        }
        Err(_) => info!("TRIAL {plugin} is over with a panic"),
    }
}

/// The price and its version.
fn price(api: &PluginApi) -> Result<(f64, String)> {
    let ask = data!({ "page": "items", "object": "diamond", "paths": vec!["price"] });
    let price: Data = api
        .call_from_thread("read", ask)?
        .get::<Data>("values")?
        .get("price")?;
    Ok((price.get("value")?, price.get("version")?))
}

/// Raises the price once and answers it when it is said to be saved.
fn raise(api: &PluginApi) -> Result<f64> {
    let (old, version) = price(api)?;
    let new = old + 1.0;
    // Used once, also after a restart.
    let id = format!("hammer-{new}-{version}");
    let set = data!({ "price": data!({ "value": new, "version": version }) });
    let change = data!({ "page": "items", "object": "diamond", "set": set });
    let answer = api.call_from_thread(
        "apply",
        data!({ "id": id.clone(), "changes": vec![change] }),
    )?;
    if answer.field("done").is_none() {
        return Err(Error::msg(format!("{answer:?}")));
    }
    let mut is_saved: bool = answer.get("saved")?;
    while !is_saved {
        thread::sleep(Duration::from_millis(5));
        let end: Option<String> = api
            .call_from_thread("order", data!({ "id": id.clone() }))?
            .get("end")?;
        is_saved = end.as_deref() == Some("done");
    }
    Ok(new)
}

/// Puts an item somewhere else, as somebody at another panel would.
fn put(api: &PluginApi, item: &str, category: &str, place: i64) -> Result<()> {
    let ask = data!({ "page": "items", "object": item, "paths": vec!["category", "place"] });
    let seen: Data = api.call_from_thread("read", ask)?.get("values")?;
    let version = |path: &str| seen.get::<Data>(path)?.get::<String>("version");
    let set = data!({
        "category": data!({ "value": category, "version": version("category")? }),
        "place": data!({ "value": place, "version": version("place")? }),
    });
    let id = format!("move-{item}-{category}-{place}-{}", version("place")?);
    let change = data!({ "page": "items", "object": item, "set": set });
    let answer = api.call_from_thread("apply", data!({ "id": id, "changes": vec![change] }))?;
    match answer.field("done") {
        Some(_) => Ok(()),
        None => Err(Error::msg(format!("{answer:?}"))),
    }
}

/// Asks both versions the same, and tells how many answers differ. What was asked for in one is known
/// in the other.
fn both(plugin: &str) -> Result<usize> {
    let new = api(plugin);
    let old = if plugin == "shop-java" {
        &JAVA_DRAFT
    } else {
        &WASM_DRAFT
    };
    let (price, version) = price(old)?;
    let set = data!({ "price": data!({ "value": price + 1.0, "version": version.clone() }) });
    let change = data!({ "page": "items", "object": "diamond", "set": set });
    let late = data!({ "id": format!("late-{version}"), "changes": vec![change.clone()] });
    let asked = [
        ("describe", data!({})),
        ("page", data!({ "page": "items" })),
        ("read", data!({ "page": "shop" })),
        ("list", data!({ "page": "items" })),
        (
            "apply",
            data!({ "id": format!("both-{version}"), "changes": vec![change] }),
        ),
        ("order", data!({ "id": format!("both-{version}") })),
        // From an old version by now.
        ("apply", late),
        ("page", data!({ "page": "nothing" })),
        ("read", data!({ "page": "shop", "swap": true })),
    ];
    let mut differ = 0;
    for (function, request) in asked {
        let first = old.call_from_thread(function, request.clone())?;
        let second = new.call_from_thread(function, request)?;
        // How far it is may be another word a moment later.
        if first != second && function != "order" {
            info!("TRIAL {plugin} {function}: {first:?} and {second:?}");
            differ += 1;
        }
    }
    Ok(differ)
}

fn hammer(plugin: &str) {
    loop {
        match raise(api(plugin)) {
            Ok(price) => info!("TRIAL {plugin} saved {price}"),
            Err(error) => return info!("TRIAL {plugin} stops: {error}"),
        }
    }
}

fn run(line: &str) {
    match line.split(' ').collect::<Vec<_>>()[..] {
        ["try", plugin, folder, file] => try_all(plugin, Path::new(folder), file, None),
        ["try", plugin, folder, file, written] => {
            try_all(plugin, Path::new(folder), file, Some(written));
        }
        ["both", plugin] => match both(plugin) {
            Ok(differ) => info!("TRIAL {plugin} answers both versions, {differ} differ"),
            Err(error) => info!("TRIAL {plugin} does not answer both versions: {error}"),
        },
        ["hammer", plugin] => hammer(plugin),
        ["price", plugin] => match price(api(plugin)) {
            Ok((price, _)) => info!("TRIAL {plugin} costs {price}"),
            Err(error) => info!("TRIAL {plugin} has no price: {error}"),
        },
        ["move", plugin, item, category, place] => {
            match put(api(plugin), item, category, place.parse().unwrap_or(0)) {
                Ok(()) => info!("TRIAL {plugin} has moved {item}"),
                Err(error) => info!("TRIAL {plugin} does not move {item}: {error}"),
            }
        }
        _ => info!("TRIAL does not know {line}"),
    }
}

impl Plugin for Visitor {
    fn load(load: &mut Load<Self>) -> Result<Self> {
        load.command(
            Command::<Self>::literal("shop-visitor")
                .requires_level(4)
                .then(
                    Command::<Self>::argument("line", ArgType::GreedyString).executes(
                        |_, _, given| {
                            let line = given.string("line").unwrap_or_default().to_owned();
                            scheduler::run_async(move || run(&line))?;
                            Ok(1)
                        },
                    ),
                ),
        )?;
        for (heard, plugin) in HEARD.iter().zip(["shop-java", "shop-wasm"]) {
            load.on_plugin_event(&format!("{plugin}:panel-changed"), move |_, _, event| {
                let page: String = event.get("page")?;
                if !heard.swap(true, Ordering::Relaxed) {
                    info!("TRIAL {plugin} tells a change on the page {page}");
                }
                Ok(())
            })?;
        }
        Ok(Self)
    }
}

sdk::export_plugin!(Visitor);
