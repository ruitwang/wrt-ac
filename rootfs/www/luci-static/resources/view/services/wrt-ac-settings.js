'use strict';
'require view';
'require form';
'require uci';

return view.extend({
	load: function() {
		return uci.load('wrt_ac');
	},

	render: function() {
		var m = new form.Map('wrt_ac', _('ImmortalWrt 无线控制器 (AC) · 全局与无线配置'),
			_('统一管理局域网内刷入 Fit-AP 固件的瘦 AP：集中下发 SSID/VLAN 配置，执行自动调频（DCA）、功率控制（TPC）与 802.11k/v/r 漫游引导。'));

		var s = m.section(form.TypedSection, 'globals', _('AC 全局策略与漫游调频参数'));
		s.anonymous = true;

		var o = s.option(form.Flag, 'enabled', _('启用 AC 控制器'));
		o.rmempty = false;

		o = s.option(form.Flag, 'auto_adopt', _('自动纳管新发现的瘦 AP'));
		o.rmempty = false;

		o = s.option(form.ListValue, 'dca_mode', _('自动调频策略 (DCA)'));
		o.value('idle_only', _('仅在 AP 空闲无终端时调频 (推荐)'));
		o.value('auto', _('周期性自动调频'));
		o.value('manual', _('仅手动触发'));

		o = s.option(form.Value, 'dca_interval', _('调频评估周期 (秒)'));
		o.datatype = 'range(60,86400)';
		o.default = '300';

		o = s.option(form.Flag, 'tpc_enabled', _('启用多 AP 自动功率控制 (TPC)'));
		o.rmempty = false;

		o = s.option(form.Flag, 'roam_enabled', _('启用 AC 集中漫游引导'));
		o.rmempty = false;

		o = s.option(form.Value, 'roam_rssi', _('触发漫游引导信号阈值 (dBm)'));
		o.datatype = 'range(-95,-40)';
		o.default = '-72';

		o = s.option(form.Value, 'kick_rssi', _('弱信号强制踢除兜底阈值 (dBm)'));
		o.datatype = 'range(-100,-60)';
		o.default = '-82';

		o = s.option(form.Flag, 'ieee80211r', _('启用 802.11r 快速漫游 (FT)'));
		o.rmempty = false;
		o = s.option(form.Flag, 'ieee80211k', _('启用 802.11k 邻居表同步'));
		o.rmempty = false;
		o = s.option(form.Flag, 'ieee80211v', _('启用 802.11v BSS 漫游引导'));
		o.rmempty = false;

		o = s.option(form.Value, 'mobility_domain', _('802.11r 漫游域 ID (4位十六进制)'));
		o.default = '4f57';

		o = s.option(form.Value, 'country', _('国家码'));
		o.default = 'CN';

		o = s.option(form.ListValue, 'htmode_2g', _('2.4GHz 频宽 (HT Mode)'));
		o.value('HE20', 'HE20 (Wi-Fi 6 · 20MHz 推荐)');
		o.value('HE40', 'HE40 (Wi-Fi 6 · 40MHz)');
		o.value('HT20', 'HT20 (20MHz)');
		o.value('HT40', 'HT40 (40MHz)');
		o.default = 'HE20';

		o = s.option(form.ListValue, 'htmode_5g', _('5GHz 频宽 (HT Mode)'));
		o.value('HE160', 'HE160 (Wi-Fi 6 · 160MHz，需 36-64 信道)');
		o.value('HE80', 'HE80 (Wi-Fi 6 · 80MHz)');
		o.value('HE40', 'HE40 (Wi-Fi 6 · 40MHz)');
		o.value('HE20', 'HE20 (Wi-Fi 6 · 20MHz)');
		o.value('VHT160', 'VHT160 (160MHz)');
		o.value('VHT80', 'VHT80 (80MHz)');
		o.default = 'HE80';

		o = s.option(form.Flag, 'dca_auto_bw', _('多 AP 160MHz 冲突自动降 80MHz'),
			_('当存在多台 AP 且 5G 设为 160MHz 时，主 AP 保持 160MHz (CH36)，其余 AP 自动降级为 80MHz (CH149) 避免同频干扰'));
		o.rmempty = false;

		o = s.option(form.Value, 'txpower_2g', _('2.4GHz 默认发射功率 (dBm)'));
		o.datatype = 'range(1,30)';
		o.default = '17';

		o = s.option(form.Value, 'txpower_5g', _('5GHz 默认发射功率 (dBm)'));
		o.datatype = 'range(1,30)';
		o.default = '20';

		var ssys = m.section(form.TypedSection, 'globals', _('AP 系统配置统一下发 (注册后自动应用)'));
		ssys.anonymous = true;

		o = ssys.option(form.ListValue, 'ap_ntp_mode', _('AP NTP 时间同步'));
		o.value('ac', _('指向 AC 控制器 (推荐)'));
		o.value('custom', _('使用自定义 NTP 服务器'));
		o.value('keep', _('保持 AP 本地设置'));
		o.default = 'ac';

		o = ssys.option(form.Value, 'ap_ntp_server', _('自定义 NTP 服务器'));
		o.depends('ap_ntp_mode', 'custom');
		o.placeholder = 'ntp.aliyun.com';

		o = ssys.option(form.ListValue, 'ap_timezone', _('AP 时区'));
		o.value('Asia/Shanghai', 'Asia/Shanghai (北京时间 UTC+8)');
		o.value('UTC', 'UTC');
		o.value('', _('保持 AP 本地设置'));
		o.default = 'Asia/Shanghai';

		o = ssys.option(form.Value, 'ap_root_password', _('统一 AP 系统密码 (root)'));
		o.password = true;
		o.placeholder = _('留空则不修改 AP 当前密码');

		o = ssys.option(form.ListValue, 'ap_led_mode', _('AP 指示灯 (LED) 状态'));
		o.value('keep', _('保持 AP 本地默认'));
		o.value('on', _('全部开启'));
		o.value('off', _('全部关闭 (夜间免打扰)'));
		o.default = 'keep';

		o = ssys.option(form.ListValue, 'ap_ssh_mode', _('AP SSH 远程管理'));
		o.value('keep', _('保持 AP 本地默认'));
		o.value('on', _('开启 SSH'));
		o.value('off', _('关闭 SSH'));
		o.default = 'keep';

		o = ssys.option(form.ListValue, 'ap_pon_mode', _('AP PON 光口控制'));
		o.value('keep', _('保持 AP 本地默认'));
		o.value('off', _('关闭 PON 光口 (省电/纯网口上联)'));
		o.value('on', _('开启 PON 光口'));
		o.default = 'keep';

		var ss = m.section(form.GridSection, 'ssid', _('统一无线模板 (SSID 下发列表)'));
		ss.addremove = true;
		ss.anonymous = false;

		o = ss.option(form.Flag, 'enabled', _('启用'));
		o.rmempty = false;
		o = ss.option(form.Value, 'ssid', _('SSID 名称'));
		o.rmempty = false;
		o = ss.option(form.ListValue, 'encryption', _('加密方式'));
		o.value('psk2+ccmp', 'WPA2-PSK (AES)');
		o.value('sae-mixed', 'WPA2/WPA3-PSK 混合');
		o.value('sae', 'WPA3-SAE');
		o.value('none', '开放网络');
		o = ss.option(form.Value, 'key', _('Wi-Fi 密码'));
		o.password = true;
		o = ss.option(form.ListValue, 'band', _('生效频段'));
		o.value('all', _('2.4G + 5G 双频合一'));
		o.value('5g', _('仅 5GHz'));
		o.value('2g', _('仅 2.4GHz'));
		o = ss.option(form.Value, 'vlan', _('绑定 VLAN ID (可选)'));
		o.placeholder = '留空不划分';

		return m.render();
	}
});
