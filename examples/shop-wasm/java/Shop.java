package shop;

import java.util.List;
import org.bukkit.Bukkit;
import org.bukkit.plugin.java.JavaPlugin;
import org.openbukkit.apis.ApiOffer;
import org.openbukkit.apis.Data;
import org.openbukkit.apis.PluginApis;

/** A shop whose pages a panel can show and change, without any helper. */
public final class Shop extends JavaPlugin {
    @Override
    public void onEnable() {
        PluginApis apis = PluginApis.of(this);
        // Events are told on the main thread, the functions run beside it.
        ShopPanel panel = new ShopPanel(new Store(getDataFolder().toPath().resolve("shop.yml")), news -> {
            if (isEnabled()) {
                Bukkit.getScheduler().runTask(this, () -> apis.publish("shop-java:panel-changed", news));
            }
        });
        // 1.0, and the draft 0.2 for a SoulPanel from before it.
        for (int[] version : new int[][] {{1, 0}, {0, 2}}) {
            ApiOffer offer = apis.offer("shop-java:panel", version[0], version[1])
                    .openAsync("describe", call -> panel.answer("describe", call.caller(), call.request()));
            for (String function : List.of("page", "read", "list", "options", "apply", "order")) {
                offer.restrictedAsync(function, call -> panel.answer(function, call.caller(), call.request()));
            }
            offer.register();
        }
    }
}
