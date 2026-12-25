package shop;

import java.math.BigDecimal;
import java.util.List;
import org.openbukkit.apis.Data;

/** A value of a page: what it is called and what it may be. {@code start} holds if nobody says another one. */
record Field(String path, String title, String help, String unit, Data shape, Object start) {
    /** The settings have one object without a name, the other pages have many. */
    record Page(String id, String title, boolean objects, List<Field> fields) {
        Field field(Object path) {
            return fields.stream().filter(field -> field.path().equals(path)).findFirst().orElse(null);
        }
    }

    /** In the order of the menu. */
    static final List<Page> PAGES = List.of(
            new Page("shop", "Shop", false, List.of(
                    new Field("open", "Open", "Whether players can buy and sell.", null, shape("yes-no"), true),
                    new Field("tax", "Tax on sales", "Is taken off what players get.", "%",
                            shape("decimal").with("from", 0.0).with("to", 100.0).with("decimals", 1), 0.0))),
            new Page("categories", "Categories", true, List.of(
                    new Field("title", "Title", null, null, shape("text").with("least", 1).with("most", 32), null),
                    new Field("place", "Place", "The lowest comes first.", null, whole(10_000), 0L))),
            new Page("items", "Items", true, List.of(
                    new Field("category", "Category", "Another one moves the item there.", null,
                            shape("text").with("least", 1).with("most", 64), null),
                    new Field("price", "Price", "For one.", "coins",
                            shape("decimal").with("from", 0.01).with("to", 1_000_000.0).with("decimals", 2), null),
                    new Field("place", "Place", "Within its category, the lowest comes first.", null,
                            whole(10_000), 0L))));

    private static Data shape(String kind) {
        return new Data().with("kind", kind);
    }

    private static Data whole(long to) {
        return shape("whole").with("from", 0).with("to", to);
    }

    static Page page(Object id) {
        return PAGES.stream().filter(page -> page.id().equals(id)).findFirst().orElse(null);
    }

    /** The same number as other plugins and files write it: 5 is a price, too. */
    Object read(Object value) {
        return switch (shape.text("kind")) {
            case "decimal" -> value instanceof Number number ? (Object) number.doubleValue() : value;
            case "whole" -> value instanceof Integer number ? (Object) number.longValue() : value;
            default -> value;
        };
    }

    /** What is wrong with a value, or null. */
    String wrong(Object value) {
        if (value == null) {
            return "It is needed";
        }
        return switch (shape.text("kind")) {
            case "yes-no" -> value instanceof Boolean ? null : "It is yes or no";
            case "whole" -> value instanceof Long number
                    && number >= shape.integer("from") && number <= shape.integer("to") ? null : range();
            case "decimal" -> value instanceof Double number
                    && number >= shape.number("from") && number <= shape.number("to")
                    && BigDecimal.valueOf(number).stripTrailingZeros().scale() <= shape.integer("decimals")
                    ? null : range() + " with at most " + shape.integer("decimals") + " decimals";
            default -> value instanceof String text && text.codePointCount(0, text.length()) >= shape.integer("least")
                    && text.codePointCount(0, text.length()) <= shape.integer("most")
                    ? null : "It has " + shape.integer("least") + " to " + shape.integer("most") + " letters";
        };
    }

    private String range() {
        return "It is a number from " + shape.get("from") + " to " + shape.get("to");
    }
}
