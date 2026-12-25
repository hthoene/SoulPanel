package shop;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.bukkit.configuration.InvalidConfigurationException;
import org.bukkit.configuration.file.YamlConfiguration;

/** The contents of the shop and their one file. Whoever uses it takes care that only one thread does. */
final class Store {
    /** The file holds something that is not a shop. */
    static final class Damaged extends Exception {
        Damaged(String text) {
            super(text);
        }
    }

    private final Path file;
    /** What the file held when it was last read or written. */
    private byte[] known;
    private Map<String, Map<String, Map<String, Object>>> pages = start();

    Store(Path file) {
        this.file = file;
    }

    /** Page, object, path, value; the settings are the one object without a name. An edit by hand is taken over. */
    Map<String, Map<String, Map<String, Object>>> pages() throws IOException, Damaged {
        byte[] now;
        try {
            now = Files.readAllBytes(file);
        } catch (NoSuchFileException none) {
            if (known == null) {
                // The first start: now there is something to edit.
                replace(pages);
            }
            return pages;
        }
        if (!Arrays.equals(now, known)) {
            pages = read(new String(now, StandardCharsets.UTF_8));
            known = now;
        }
        return pages;
    }

    /** Afterwards it is in force and on the disk, also after a loss of power; or nothing has changed. */
    void replace(Map<String, Map<String, Map<String, Object>>> all) throws IOException {
        YamlConfiguration yaml = new YamlConfiguration();
        for (Field.Page page : Field.PAGES) {
            Map<String, Map<String, Object>> objects = all.get(page.id());
            if (!page.objects()) {
                yaml.set(page.id(), objects.get(""));
                continue;
            }
            List<Map<String, Object>> list = new ArrayList<>();
            objects.forEach((name, values) -> {
                Map<String, Object> entry = new LinkedHashMap<>();
                entry.put("name", name);
                entry.putAll(values);
                list.add(entry);
            });
            yaml.set(page.id(), list);
        }
        byte[] content = yaml.saveToString().getBytes(StandardCharsets.UTF_8);
        Files.createDirectories(file.getParent());
        Path part = file.resolveSibling(file.getFileName() + ".part");
        try (FileChannel channel = FileChannel.open(part, StandardOpenOption.CREATE,
                StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE)) {
            ByteBuffer rest = ByteBuffer.wrap(content);
            while (rest.hasRemaining()) {
                channel.write(rest);
            }
            channel.force(true);
        }
        Files.move(part, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        known = content;
        pages = all;
        try (FileChannel folder = FileChannel.open(file.getParent(), StandardOpenOption.READ)) {
            folder.force(true);
        } catch (IOException notHere) {
            // Windows cannot open folders and needs no flush of them.
        }
    }

    private static Map<String, Map<String, Map<String, Object>>> read(String text) throws Damaged {
        YamlConfiguration yaml = new YamlConfiguration();
        try {
            yaml.loadFromString(text);
        } catch (InvalidConfigurationException wrong) {
            throw new Damaged(wrong.getMessage());
        }
        Map<String, Map<String, Map<String, Object>>> all = new LinkedHashMap<>();
        for (Field.Page page : Field.PAGES) {
            Map<String, Map<String, Object>> objects = new TreeMap<>();
            if (page.objects()) {
                for (Map<?, ?> entry : yaml.getMapList(page.id())) {
                    String name = String.valueOf(entry.get("name"));
                    if (objects.put(name, values(page, name, entry)) != null) {
                        throw new Damaged(page.id() + " has " + name + " twice");
                    }
                }
            } else {
                Map<String, Object> section = yaml.isConfigurationSection(page.id())
                        ? yaml.getConfigurationSection(page.id()).getValues(false) : Map.of();
                objects.put("", values(page, "", section));
            }
            all.put(page.id(), objects);
        }
        for (Map.Entry<String, Map<String, Object>> item : all.get("items").entrySet()) {
            if (!all.get("categories").containsKey(item.getValue().get("category"))) {
                throw new Damaged("the category of " + item.getKey() + " does not exist");
            }
        }
        return all;
    }

    private static Map<String, Object> values(Field.Page page, String name, Map<?, ?> written) throws Damaged {
        Map<String, Object> values = new LinkedHashMap<>();
        for (Field field : page.fields()) {
            Object value = written.containsKey(field.path()) ? field.read(written.get(field.path())) : field.start();
            String wrong = field.wrong(value);
            if (wrong != null) {
                throw new Damaged((page.id() + " " + name).strip() + ": " + field.path() + ": " + wrong);
            }
            values.put(field.path(), value);
        }
        return values;
    }

    private static Map<String, Map<String, Map<String, Object>>> start() {
        Map<String, Map<String, Object>> categories = new TreeMap<>();
        categories.put("ores", Map.of("title", "Ores", "place", 10L));
        categories.put("food", Map.of("title", "Food", "place", 20L));
        Map<String, Map<String, Object>> items = new TreeMap<>();
        items.put("diamond", Map.of("category", "ores", "price", 120.0, "place", 10L));
        items.put("coal", Map.of("category", "ores", "price", 1.5, "place", 20L));
        items.put("bread", Map.of("category", "food", "price", 3.0, "place", 10L));
        Map<String, Map<String, Map<String, Object>>> all = new LinkedHashMap<>();
        all.put("shop", new TreeMap<>(Map.of("", Map.of("open", true, "tax", 0.0))));
        all.put("categories", categories);
        all.put("items", items);
        return all;
    }
}
