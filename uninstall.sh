#!/bin/sh
set -eu

echo "[1/3] Stopping and disabling wrt-ac ..."
if [ -x /etc/init.d/wrt-ac ]; then
	/etc/init.d/wrt-ac stop 2>/dev/null || true
	/etc/init.d/wrt-ac disable 2>/dev/null || true
fi

echo "[2/3] Removing wrt-ac files ..."
rm -f \
	/etc/config/wrt_ac \
	/etc/init.d/wrt-ac \
	/etc/uci-defaults/99-wrt-ac \
	/usr/libexec/wrt-ac-engine \
	/usr/libexec/wrt-ac-ssh \
	/usr/libexec/rpcd/luci.wrt-ac \
	/usr/libexec/rpcd/vantage.collector \
	/usr/share/luci/menu.d/luci-app-wrt-ac.json \
	/usr/share/rpcd/acl.d/luci-app-wrt-ac.json \
	/www/cgi-bin/wrt-ac \
	/www/luci-static/resources/view/services/wrt-ac.js \
	/www/luci-static/resources/view/services/wrt-ac-heatmap.js \
	/www/luci-static/resources/view/services/wrt-ac-settings.js

echo "[3/3] Refreshing rpcd and LuCI cache ..."
rm -f /tmp/luci-indexcache* /tmp/luci-modulecache/* 2>/dev/null || true
/etc/init.d/rpcd restart 2>/dev/null || true

echo "Done! wrt-ac uninstalled."
