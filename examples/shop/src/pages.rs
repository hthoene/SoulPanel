//! What the pages are made of.

use soulkit_api::panel::{
    Block, CHOSEN, Choice, Column, Description, FILES, Mark, Noun, PageInfo, PageText, Shape, Size,
    UNSAVED,
};

/// The page of settings.
pub const SETTINGS: &str = "settings";
/// The page with a table.
pub const ANIMALS: &str = "animals";
/// A value that never leaves the plugin.
pub const PASSWORD: &str = "door.password";
/// How long it takes until a change is on the disk, to try out what happens meanwhile.
pub const WRITING: &str = "writing-seconds";
/// What twelve eggs cost, which follows from the price of one.
pub const DOZEN: &str = "dozen";

/// Gives some food to the animals somebody has chosen in the table.
pub const FEED: &str = "feed";
/// Calculates a price.
pub const SUGGEST: &str = "suggest";
/// Goes on for longer.
pub const COUNT: &str = "count";
/// Gives power, since it runs a command.
pub const SELL: &str = "sell";

/// Which pages there are.
pub fn description() -> Description {
    let mut animals = PageInfo::objects(ANIMALS, "Animals");
    animals.verbs = ["change", "make", "remove"].map(Into::into).into();
    animals.mark = Mark::Careful;
    let mut pages = Description::new(vec![PageInfo::new(SETTINGS, "Settings"), animals]);
    pages
        .can
        .extend([FILES, CHOSEN, UNSAVED].map(str::to_owned));
    pages
}

fn settings() -> PageText {
    let door = [
        Block::field(
            "door.greeting",
            "Greeting at the door",
            Shape::text(0, Some(60)),
        )
        .mark(Mark::Normal),
        Block::field(PASSWORD, "Password", Shape::text(8, Some(64)))
            .mark(Mark::Normal)
            .secret(),
    ];
    PageText::new(vec![
        Block::field("name", "Name", Shape::text(1, Some(30)))
            .help("What stands above the door. It cannot be \"closed\".")
            .mark(Mark::Normal),
        Block::field("open", "Open", Shape::yes_no()).mark(Mark::Normal),
        Block::field("price", "Price of an egg", Shape::whole(1, 1000))
            .mark(Mark::Normal)
            .default(10)
            .unit("coins")
            .sized(Size::Half),
        Block::field(DOZEN, "Price of a dozen", Shape::whole(12, 12_000))
            .help("Follows from the price of one, also while it is typed.")
            .mark(Mark::Locked)
            .made_of(["price"])
            .unit("coins")
            .sized(Size::Half),
        Block::field("command", "Command after a sale", Shape::text(0, Some(200)))
            .help("The console runs it, so it can do everything.")
            .mark(Mark::Power),
        Block::field(
            WRITING,
            "Time until a change is on the disk",
            Shape::whole(0, 600),
        )
        .help("Only to try out what happens meanwhile.")
        .mark(Mark::Normal)
        .unit("s"),
        Block::section("door", "Door", door),
        Block::button(SUGGEST, "Suggest a price")
            .help("Puts a price into the field above. Nothing is changed until it is saved.")
            .mark(Mark::Normal)
            .with(
                "blocks",
                vec![
                    Block::field("costs", "What an egg costs you", Shape::whole(1, 500))
                        .mark(Mark::Normal)
                        .unit("coins"),
                ],
            ),
        Block::button(COUNT, "Count all eggs")
            .help("Takes ten seconds, to try out what goes on for longer.")
            .mark(Mark::Normal),
        Block::button(SELL, "Sell an egg")
            .help("Only says so. It would run the command after a sale, so it counts as power."),
    ])
}

fn animals() -> PageText {
    let kinds = ["lion", "ape", "zebra"].map(Choice::new);
    let (kind, weight) = (Shape::word(kinds), Shape::whole(1, 9000));
    let mut first = Column::new("kind", "Kind", kind.clone());
    let mut second = Column::new("weight", "Weight", weight.clone());
    (first.sort, second.sort, second.unit) = (true, true, Some("kg".to_owned()));
    let table = Block::table("all", [first, second])
        .filters(["kind"])
        .noun(Noun::new("animal", "animals"), "No animals yet.")
        .for_chosen([Block::button(FEED, "Feed")
            .help("Each gains a kilogram.")
            .mark(Mark::Normal)]);
    let mut page = PageText::new(vec![table]);
    page.object = Some(vec![
        Block::field("kind", "Kind", kind).mark(Mark::Normal),
        Block::field("weight", "Weight", weight)
            .mark(Mark::Normal)
            .unit("kg"),
    ]);
    page
}

/// What a page is made of, if there is one with this name.
pub fn page(name: &str) -> Option<PageText> {
    match name {
        SETTINGS => Some(settings()),
        ANIMALS => Some(animals()),
        _ => None,
    }
}
