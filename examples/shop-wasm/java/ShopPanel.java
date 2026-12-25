package shop;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Consumer;
import org.openbukkit.apis.Data;

/** The shop as the interface shop-java:panel, docs/panel.md of SoulKit. */
final class ShopPanel {
    private static final int MOST_OBJECTS = 10_000;
    private static final int MOST_ROWS = 100;

    /** A no: nothing has changed. */
    private static final class Refusal extends Exception {
        final transient Data answer;

        Refusal(String word, String text) {
            super(text);
            answer = new Data().with("refused", word).with("text", text);
        }

        Refusal(String word, String text, List<Data> at) {
            this(word, text);
            answer.with("at", at);
        }
    }

    private final Store store;
    private final Consumer<Data> news;
    /** What the last requests were answered, so that none is carried out twice. */
    private final Map<List<String>, Data> answers = new LinkedHashMap<>() {
        @Override
        protected boolean removeEldestEntry(Map.Entry<List<String>, Data> eldest) {
            return size() > 256;
        }
    };

    ShopPanel(Store store, Consumer<Data> news) {
        this.store = store;
        this.news = news;
    }

    synchronized Data answer(String function, String caller, Data request) {
        try {
            return switch (function) {
                case "describe" -> describe();
                case "page" -> page(request);
                case "read" -> read(request);
                case "list" -> list(request);
                case "options" -> options(request);
                case "apply" -> apply(caller, request);
                case "order" -> order(caller, request);
                default -> throw new Refusal("not-found", "There is no function " + function);
            };
        } catch (Refusal no) {
            return no.answer;
        } catch (Store.Damaged damaged) {
            return new Refusal("closed", "shop.yml is damaged: " + damaged.getMessage()).answer;
        } catch (IOException problem) {
            return new Refusal("closed", "shop.yml cannot be read: " + problem.getMessage()).answer;
        } catch (RuntimeException unreadable) {
            // Something is missing or of another kind.
            return new Refusal("not-understood", "The request cannot be read").answer;
        }
    }

    private static Data describe() {
        List<Data> pages = new ArrayList<>();
        for (Field.Page page : Field.PAGES) {
            Data info = new Data().with("id", page.id()).with("title", page.title()).with("mark", "normal");
            if (page.objects()) {
                info.with("kind", "objects").with("verbs", List.of("change", "make", "remove"));
            }
            pages.add(info);
        }
        return new Data().with("pages", pages);
    }

    private static Data page(Data request) throws Refusal {
        only(request, "", "page");
        Field.Page page = known(request);
        List<Data> fields = new ArrayList<>();
        List<Data> columns = new ArrayList<>();
        for (Field field : page.fields()) {
            Data block = new Data().with("kind", "field").with("id", field.path()).with("path", field.path())
                    .with("title", field.title()).with("shape", field.shape()).with("mark", "normal");
            Data column = new Data().with("path", field.path()).with("title", field.title())
                    .with("shape", field.shape()).with("sort", true).with("edit", true);
            if (field.help() != null) {
                block.with("help", field.help());
            }
            if (field.unit() != null) {
                block.with("unit", field.unit());
                column.with("unit", field.unit());
            }
            if (field.start() != null) {
                block.with("default", field.start());
            }
            if (field.path().equals("category")) {
                block.with("options", true);
            }
            fields.add(block);
            columns.add(column);
        }
        if (!page.objects()) {
            return new Data().with("blocks", fields);
        }
        boolean items = page.id().equals("items");
        Data order = new Data().with("path", "place");
        if (items) {
            order.with("within", "category");
        }
        Data table = new Data().with("kind", "table").with("id", "all").with("columns", columns).with("order", order)
                .with("filters", page.fields().stream().map(Field::path).toList())
                .with("noun", new Data().with("one", items ? "item" : "category").with("many", page.id()))
                .with("empty", items ? "Nothing is for sale." : "There are no categories.");
        return new Data().with("blocks", List.of(table)).with("object", fields).with("removal",
                items ? "Nobody can buy or sell it any more." : "Only an empty category can go.");
    }

    private Data read(Data request) throws Refusal, IOException, Store.Damaged {
        only(request, "", "page", "object", "paths", "after");
        Field.Page page = known(request);
        Map<String, Object> values = store.pages().get(page.id()).get(name(page, request));
        if (values == null) {
            throw new Refusal("not-found", "There is no " + request.get("object"));
        }
        Data answer = new Data().with("values", values(paths(page, request), values));
        return page.objects() ? answer.with("version", version(values)) : answer;
    }

    private Data list(Data request) throws Refusal, IOException, Store.Damaged {
        // Without the ability jump-1 nobody may ask to skip rows.
        only(request, "", "page", "count", "after", "search", "where", "sort", "paths");
        Field.Page page = known(request);
        if (!page.objects()) {
            throw new Refusal("not-found", "This page has no objects");
        }
        List<Field> paths = paths(page, request);
        List<Map.Entry<String, Map<String, Object>>> found =
                new ArrayList<>(store.pages().get(page.id()).entrySet());
        if (request.get("search") != null) {
            String text = request.text("search").toLowerCase(Locale.ROOT);
            found.removeIf(entry -> !entry.getKey().contains(text) && entry.getValue().values().stream()
                    .noneMatch(value -> value instanceof String s && s.toLowerCase(Locale.ROOT).contains(text)));
        }
        List<?> conditions = request.get("where") == null ? List.of() : request.list("where");
        for (int i = 0; i < conditions.size(); i++) {
            Data condition = (Data) conditions.get(i);
            only(condition, "where[" + i + "].", "path", "is", "from", "to");
            Field field = field(page, condition.get("path"));
            List<?> is = condition.get("is") == null ? null
                    : condition.list("is").stream().map(field::read).toList();
            double from = condition.get("from") == null ? Double.NEGATIVE_INFINITY : condition.number("from");
            double to = condition.get("to") == null ? Double.POSITIVE_INFINITY : condition.number("to");
            boolean range = condition.get("from") != null || condition.get("to") != null;
            found.removeIf(entry -> {
                Object value = entry.getValue().get(field.path());
                return is != null && !is.contains(value) || range
                        && !(value instanceof Number n && n.doubleValue() >= from && n.doubleValue() <= to);
            });
        }
        found.sort(order(page, request));
        int count = request.get("count") == null ? MOST_ROWS
                : (int) Math.clamp(request.integer("count"), 1, MOST_ROWS);
        int start = request.get("after") == null ? 0 : Integer.parseUnsignedInt(request.text("after"));
        List<Data> rows = found.stream().skip(start).limit(count).map(entry -> new Data()
                .with("object", entry.getKey())
                .with("values", values(paths, entry.getValue()))
                .with("version", version(entry.getValue()))).toList();
        Data answer = new Data().with("rows", rows).with("total", found.size());
        return start + rows.size() < found.size() && !rows.isEmpty()
                ? answer.with("next", Integer.toString(start + rows.size())) : answer;
    }

    /** As the shop shows them, or by the values that are asked for, the first counts most. */
    @SuppressWarnings("unchecked")
    private Comparator<Map.Entry<String, Map<String, Object>>> order(Field.Page page, Data request)
            throws Refusal, IOException, Store.Damaged {
        Map<String, Map<String, Object>> categories = store.pages().get("categories");
        Comparator<Map.Entry<String, Map<String, Object>>> shown = Comparator.comparing(entry ->
                page.id().equals("items") ? (Long) categories.get(entry.getValue().get("category")).get("place") : 0L);
        shown = shown.thenComparing(entry -> String.valueOf(entry.getValue().get("category")))
                .thenComparing(entry -> (Long) entry.getValue().get("place"))
                .thenComparing(Map.Entry::getKey);
        Comparator<Map.Entry<String, Map<String, Object>>> all = (one, other) -> 0;
        List<?> sorts = request.get("sort") == null ? List.of() : request.list("sort");
        for (Object one : sorts) {
            Data sort = (Data) one;
            only(sort, "sort[].", "path", "down");
            String path = field(page, sort.get("path")).path();
            Comparator<Map.Entry<String, Map<String, Object>>> asked =
                    Comparator.comparing(entry -> (Comparable<Object>) entry.getValue().get(path));
            all = all.thenComparing(sort.get("down") != null && sort.bool("down") ? asked.reversed() : asked);
        }
        return all.thenComparing(shown);
    }

    private Data options(Data request) throws Refusal, IOException, Store.Damaged {
        only(request, "", "page", "object", "path", "text", "with", "count");
        if (!known(request).id().equals("items") || !"category".equals(request.get("path"))) {
            throw new Refusal("not-found", "There are no proposals for this value");
        }
        String text = request.get("text") == null ? "" : request.text("text").toLowerCase(Locale.ROOT);
        long count = request.get("count") == null ? 50 : Math.clamp(request.integer("count"), 1, 50);
        List<Data> all = store.pages().get("categories").entrySet().stream()
                .filter(entry -> entry.getKey().contains(text)
                        || entry.getValue().get("title").toString().toLowerCase(Locale.ROOT).contains(text))
                .map(entry -> new Data().with("value", entry.getKey()).with("title", entry.getValue().get("title")))
                .toList();
        return new Data().with("options", all.stream().limit(count).toList()).with("more", all.size() > count);
    }

    /** One change that can be understood: {@code verb} is set, make or remove. */
    private record Change(Field.Page page, String object, String verb, Data request) {}

    private Data apply(String caller, Data request) throws Refusal, IOException, Store.Damaged {
        only(request, "", "id", "changes", "asked");
        List<String> id = List.of(caller, request.text("id"));
        if (answers.containsKey(id)) {
            return answers.get(id);
        }
        List<Change> changes = new ArrayList<>();
        for (Object change : request.list("changes")) {
            changes.add(understood((Data) change, "changes[" + changes.size() + "]."));
        }

        Map<String, Map<String, Map<String, Object>>> all = new LinkedHashMap<>();
        store.pages().forEach((page, objects) -> all.put(page, new TreeMap<>(objects)));
        List<Data> before = new ArrayList<>();
        List<Data> conflicts = new ArrayList<>();
        List<Data> wrong = new ArrayList<>();
        for (int i = 0; i < changes.size(); i++) {
            before.add(carryOut(changes.get(i), i, all.get(changes.get(i).page().id()), conflicts, wrong));
        }
        if (!conflicts.isEmpty()) {
            throw new Refusal("conflict", "Somebody else has changed it", conflicts);
        }
        for (Map.Entry<String, Map<String, Object>> item : all.get("items").entrySet()) {
            // One that lacks its category is among the wrong ones already.
            if (item.getValue().get("category") != null
                    && !all.get("categories").containsKey(item.getValue().get("category"))) {
                wrong.add(homeless(changes, item.getKey(), item.getValue().get("category")));
            }
        }
        if (!wrong.isEmpty()) {
            throw new Refusal("invalid", "A value is wrong", wrong);
        }
        if (all.get("items").size() > MOST_OBJECTS || all.get("categories").size() > MOST_OBJECTS) {
            throw new Refusal("limit", "There are at most " + MOST_OBJECTS);
        }

        // First on the disk, then in force: so "saved" is always true.
        try {
            store.replace(all);
        } catch (IOException problem) {
            throw new Refusal("not-saved", "The shop cannot be written: " + problem.getMessage());
        }
        List<Data> done = new ArrayList<>();
        for (int i = 0; i < changes.size(); i++) {
            Change change = changes.get(i);
            Map<String, Object> now = all.get(change.page().id()).get(change.object());
            Data entry = new Data().with("page", change.page().id()).with("before", before.get(i));
            Data changed = new Data().with("page", change.page().id());
            if (change.page().objects()) {
                entry.with("object", change.object()).with("version", now == null ? "none" : version(now));
                changed.with("object", change.object());
            }
            List<Field> named = change.page().fields().stream().filter(field -> !change.verb().equals("remove")
                    && change.request().data(change.verb()).fields().containsKey(field.path())).toList();
            done.add(entry.with("values", now == null ? new Data() : values(named, now)));
            news.accept(changed);
        }
        Data answer = new Data().with("done", done).with("saved", true);
        answers.put(id, answer);
        return answer;
    }

    private static Change understood(Data change, String place) throws Refusal {
        only(change, place, "page", "object", "set", "make", "remove");
        Field.Page page = known(change);
        List<String> verbs = List.of("set", "make", "remove").stream()
                .filter(verb -> change.get(verb) != null).toList();
        if (verbs.size() != 1 || !page.objects() && !verbs.get(0).equals("set")) {
            throw unknown(place + (verbs.isEmpty() ? "set" : verbs.get(verbs.size() - 1)));
        }
        String verb = verbs.get(0);
        if (!verb.equals("remove")) {
            for (Map.Entry<String, Object> value : change.data(verb).fields().entrySet()) {
                field(page, value.getKey());
                if (verb.equals("set")) {
                    only((Data) value.getValue(), place + "set." + value.getKey() + ".", "value", "version");
                    ((Data) value.getValue()).text("version");
                }
            }
        }
        return new Change(page, name(page, change), verb, change);
    }

    /** Changes the copy, notes what speaks against it and answers what was there before. */
    private static Data carryOut(Change change, int number, Map<String, Map<String, Object>> objects,
            List<Data> conflicts, List<Data> wrong) throws Refusal {
        Map<String, Object> old = objects.get(change.object());
        Data before = new Data();
        if (change.verb().equals("make")) {
            if (old != null) {
                throw new Refusal("exists", change.object() + " exists already",
                        List.of(new Data().with("change", number)));
            }
            if (!change.object().matches("[a-z0-9_-]{1,64}")) {
                wrong.add(new Data().with("change", number).with("text", "A name has 1 to 64 of a-z, 0-9, - and _"));
            }
            Map<String, Object> made = new LinkedHashMap<>();
            for (Field field : change.page().fields()) {
                Object value = change.request().data("make").get(field.path());
                check(field, value == null ? field.start() : field.read(value), number, made, wrong);
            }
            objects.put(change.object(), made);
            return before;
        }
        if (old == null) {
            throw new Refusal("not-found", "There is no " + change.object(),
                    List.of(new Data().with("change", number)));
        }
        if (change.verb().equals("remove")) {
            if (!version(old).equals(change.request().text("remove"))) {
                conflicts.add(new Data().with("change", number).with("version", version(old)));
            }
            old.forEach(before::with);
            objects.remove(change.object());
            return before;
        }
        Map<String, Object> changed = new LinkedHashMap<>(old);
        for (Map.Entry<String, Object> set : change.request().data("set").fields().entrySet()) {
            Field field = change.page().field(set.getKey());
            Data wanted = (Data) set.getValue();
            Object now = old.get(field.path());
            before.with(field.path(), now);
            if (!version(now).equals(wanted.text("version"))) {
                conflicts.add(new Data().with("change", number).with("path", field.path())
                        .with("value", now).with("version", version(now)));
            }
            check(field, field.read(wanted.get("value")), number, changed, wrong);
        }
        objects.put(change.object(), changed);
        return before;
    }

    private static void check(Field field, Object value, int number, Map<String, Object> into, List<Data> wrong) {
        String text = field.wrong(value);
        if (text != null) {
            wrong.add(new Data().with("change", number).with("path", field.path()).with("text", text));
        }
        into.put(field.path(), value);
    }

    /** An item without a category: either it was sent to one that does not exist, or its category went. */
    private static Data homeless(List<Change> changes, String item, Object category) {
        for (int i = changes.size() - 1; i >= 0; i--) {
            Change change = changes.get(i);
            if (change.page().id().equals("items") && change.object().equals(item) && !change.verb().equals("remove")
                    && change.request().data(change.verb()).get("category") != null) {
                return new Data().with("change", i).with("path", "category")
                        .with("text", "There is no category " + category);
            }
        }
        int removal = 0;
        for (int i = 0; i < changes.size(); i++) {
            if (changes.get(i).page().id().equals("categories") && changes.get(i).object().equals(category)) {
                removal = i;
            }
        }
        return new Data().with("change", removal).with("text", item + " is still in it");
    }

    private Data order(String caller, Data request) throws Refusal {
        only(request, "", "id", "cancel");
        Data answer = answers.get(List.of(caller, request.text("id")));
        if (answer == null) {
            throw new Refusal("not-found", "There is no such request");
        }
        return new Data().with("end", "done").with("answer", answer);
    }

    private static Data values(List<Field> fields, Map<String, Object> values) {
        Data all = new Data();
        for (Field field : fields) {
            Object value = values.get(field.path());
            all.with(field.path(), new Data().with("value", value).with("version", version(value)));
        }
        return all;
    }

    /** Made of the content, so it stays right after a restart and an edit by hand. */
    private static String version(Object content) {
        Object sorted = content instanceof Map<?, ?> map ? new TreeMap<>(map) : content;
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256")
                    .digest(sorted.toString().getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash, 0, 12);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Refuses everything this plugin does not know, except hints. */
    private static void only(Data data, String place, String... known) throws Refusal {
        for (String name : data.fields().keySet()) {
            if (!Set.of(known).contains(name) && !(place.isEmpty() && name.startsWith("_"))) {
                throw unknown(place + name);
            }
        }
    }

    private static Refusal unknown(String place) {
        Refusal refusal = new Refusal("not-understood", "This plugin does not know " + place);
        refusal.answer.with("field", place);
        return refusal;
    }

    private static Field.Page known(Data request) throws Refusal {
        Field.Page page = Field.page(request.get("page"));
        if (page == null) {
            throw new Refusal("not-found", "There is no such page");
        }
        return page;
    }

    private static Field field(Field.Page page, Object path) throws Refusal {
        Field field = page.field(path);
        if (field == null) {
            throw new Refusal("not-found", "There is no value " + path);
        }
        return field;
    }

    private static List<Field> paths(Field.Page page, Data request) throws Refusal {
        if (request.get("paths") == null) {
            return page.fields();
        }
        List<Field> fields = new ArrayList<>();
        for (Object path : request.list("paths")) {
            fields.add(field(page, path));
        }
        return fields;
    }

    /** The object a request means; the settings have none. */
    private static String name(Field.Page page, Data request) throws Refusal {
        if (page.objects() != (request.get("object") != null)) {
            throw new Refusal("not-found", page.objects() ? "Which object?" : "This page has no objects");
        }
        return page.objects() ? Objects.requireNonNull(request.text("object")) : "";
    }
}
