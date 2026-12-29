'use strict';
'require view';
'require rpc';
'require form';
'require uci';
'require ui';
'require poll';

var callGetStatus = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'get_status',
	expect: {}
});

var callRecalcDca = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'recalc_dca',
	expect: {}
});

var callPushConfig = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'push_config',
	expect: {}
});

var callApAction = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'ap_action',
	params: ['mac', 'action', 'file', 'keep_config'],
	expect: {}
});

var callSetApName = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'set_ap_name',
	params: ['mac', 'hostname'],
	expect: {}
});

var callDeleteAp = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'delete_ap',
	params: ['mac'],
	expect: {}
});

var callStageFirmware = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'stage_firmware',
	params: ['filename'],
	expect: {}
});

var callDeleteFirmware = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'delete_firmware',
	params: ['filename'],
	expect: {}
});

var callSaveFloorplan = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'save_floorplan',
	expect: {}
});

var callDeleteFloorplan = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'delete_floorplan',
	expect: {}
});

var callSaveLayout = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'save_layout',
	params: ['layout'],
	expect: {}
});

function fmtTs(ts) {
	if (!ts) return '-';
	return new Date(ts * 1000).toTimeString().slice(0, 8);
}

function detectModelToken(str) {
	var s = String(str || '').toLowerCase().replace(/2\.5g/g, '2p5g').replace(/sk_d847n/g, 'sk-d847n');
	var known = ['tyfza1', 'tyfca1', 'tyca1', 'pt1500', 'pt1570', 'f7615uv3b', 'f7615', 'f7607', 'g7615', 'sk-d847n', 'sk-847n'];
	for (var i = 0; i < known.length; i++) {
		if (s.indexOf(known[i]) >= 0) return known[i];
	}
	return '';
}

function fmtHwOffload(hw) {
	if (!hw) return '常规';
	if (hw.platform === 'zte' || hw.npu_offload || hw.fe_offload) {
		var parts = [];
		if (hw.npu_offload) parts.push('NPU');
		if (hw.fe_offload) parts.push('FE');
		if (!parts.length && hw.nf_flow_offload) parts.push('Flow');
		return parts.length ? (parts.join(' + ') + ' 硬件加速') : '常规';
	}
	if (hw.pe_offload) return 'PE 硬件加速';
	if (hw.nf_flow_offload) return 'Flow Offload';
	return '常规';
}

function checkFwMatch(ap, fw) {
	var apTok = detectModelToken((ap.board_name || '') + ' ' + (ap.model || ''));
	var fwHint = fw.target_hint || '';
	var fwTok = detectModelToken(fwHint + ' ' + (fw.name || ''));
	if (!apTok) return { ok: !!fwTok, fwModel: fwHint || fwTok || '未知型号' };
	if (!fwTok) return { ok: false, fwModel: fwHint || '未知型号' };
	return { ok: apTok === fwTok, fwModel: fwHint || fwTok };
}

function radioChannels(ch, htmode, band) {
	ch = +ch || 0;
	if (!ch) return [];
	var hm = String(htmode || '').toUpperCase();
	var w = hm.indexOf('160') >= 0 ? 160 : (hm.indexOf('80') >= 0 ? 80 : (hm.indexOf('40') >= 0 ? 40 : 20));
	if (band === '2g' || (ch >= 1 && ch <= 14)) {
		if (w >= 40) {
			var c2 = (ch <= 7) ? [ch, ch + 4] : [ch - 4, ch];
			return c2.filter(function(x) { return x >= 1 && x <= 13; });
		}
		return [ch];
	}
	var groups160 = [
		[36, 40, 44, 48, 52, 56, 60, 64],
		[100, 104, 108, 112, 116, 120, 124, 128]
	];
	var groups80 = [
		[36, 40, 44, 48],
		[52, 56, 60, 64],
		[100, 104, 108, 112],
		[116, 120, 124, 128],
		[132, 136, 140, 144],
		[149, 153, 157, 161]
	];
	var groups40 = [
		[36, 40], [44, 48], [52, 56], [60, 64],
		[100, 104], [108, 112], [116, 120], [124, 128],
		[132, 136], [140, 144], [149, 153], [157, 161]
	];
	var pool = w === 160 ? groups160 : (w === 80 ? groups80 : (w === 40 ? groups40 : []));
	for (var i = 0; i < pool.length; i++) {
		if (pool[i].indexOf(ch) >= 0) return pool[i];
	}
	return [ch];
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: function() {
		return Promise.all([
			uci.load('wrt_ac'),
			L.resolveDefault(callGetStatus(), { ok: false })
		]);
	},

	renderStatus: function(st, box) {
		box.innerHTML = '';
		if (!st || !st.ok) {
			box.appendChild(E('div', { 'class': 'alert-message warning' }, _('AC 控制器正在初始化...')));
			return;
		}

		// Summary bar
		box.appendChild(E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, _('AC 无线控制器运行总览')),
			E('div', { 'style': 'display:flex;gap:16px;flex-wrap:wrap;padding:8px 0;' }, [
				E('div', { 'class': 'kpi-card', 'style': 'padding:10px 16px;border-radius:8px;background:rgba(25,118,210,0.08);min-width:140px;' }, [
					E('div', { 'style': 'font-size:12px;color:#666;' }, _('在线瘦 AP / 总数')),
					E('div', { 'style': 'font-size:20px;font-weight:700;' }, (st.online_aps || 0) + ' / ' + (st.total_aps || 0))
				]),
				E('div', { 'class': 'kpi-card', 'style': 'padding:10px 16px;border-radius:8px;background:rgba(46,125,50,0.08);min-width:140px;' }, [
					E('div', { 'style': 'font-size:12px;color:#666;' }, _('全网无线终端')),
					E('div', { 'style': 'font-size:20px;font-weight:700;' }, String(st.total_clients || 0))
				]),
				E('div', { 'class': 'kpi-card', 'style': 'padding:10px 16px;border-radius:8px;background:rgba(106,27,154,0.08);min-width:160px;' }, [
					E('div', { 'style': 'font-size:12px;color:#666;' }, _('最后刷新时间')),
					E('div', { 'style': 'font-size:16px;font-weight:600;margin-top:4px;' }, fmtTs(st.ts))
				])
			])
		]));

		// AP Table
		var aps = st.aps || [];
		var apRows = [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('AP 主机名 / MAC')),
				E('th', { 'class': 'th' }, _('管理 IP')),
				E('th', { 'class': 'th' }, _('状态 / 纳管')),
				E('th', { 'class': 'th' }, _('硬件卸载')),
				E('th', { 'class': 'th' }, _('射频与信道分配')),
				E('th', { 'class': 'th' }, _('终端数')),
				E('th', { 'class': 'th' }, _('固件版本')),
				E('th', { 'class': 'th' }, _('AP 控制'))
			])
		];
		var self = this;
		// Precompute occupied channels per online AP for conflict detection
		var ownedBssids = {};
		var apOccMap = [];
		aps.forEach(function(a) {
			(a.radios || []).forEach(function(r) {
				if (r.bssid && r.bssid !== '-') ownedBssids[String(r.bssid).toLowerCase()] = a.mac;
				if (!a.online) return;
				var band = (r.channel >= 1 && r.channel <= 14) ? '2g' : '5g';
				var hm = r.htmode || (a.desired && a.desired.htmode && a.desired.htmode[band]) || '';
				apOccMap.push({ mac: a.mac, name: a.hostname || a.mac, band: band, chs: radioChannels(r.channel, hm, band) });
			});
		});

		aps.forEach(function(ap) {
			var radioNodes;
			if (!ap.online) {
				radioNodes = [E('span', { 'style': 'color:#888;' }, _('已离线（射频已停用，不参与信道分配）'))];
			} else {
				radioNodes = (ap.radios || []).map(function(r) {
					var band = (r.channel >= 1 && r.channel <= 14) ? '2g' : '5g';
					var hm = r.htmode || (ap.desired && ap.desired.htmode && ap.desired.htmode[band]) || '';
					var chList = radioChannels(r.channel, hm, band);
					var bwLabel = hm ? hm : (chList.length >= 8 ? '160M' : (chList.length >= 4 ? '80M' : (chList.length >= 2 ? '40M' : '20M')));
					var bStr = (r.busy_pct != null) ? (' · 忙' + r.busy_pct + '%') : '';

					var conflicts = [];
					apOccMap.forEach(function(other) {
						if (other.mac === ap.mac || other.band !== band) return;
						var hit = chList.some(function(c) { return other.chs.indexOf(c) >= 0; });
						if (hit && conflicts.indexOf(other.name) < 0) conflicts.push(other.name);
					});
					var strongNb = null;
					(r.scan_neighbors || []).forEach(function(nb) {
						var nmac = nb.bssid ? ownedBssids[String(nb.bssid).toLowerCase()] : null;
						if (nmac) return;
						if (chList.indexOf(+nb.channel) >= 0 && (+nb.signal || -99) > -65) {
							if (!strongNb || nb.signal > strongNb.signal) strongNb = nb;
						}
					});

					var statusEl;
					if (conflicts.length) {
						statusEl = E('span', { 'style': 'color:#c62828;font-weight:600;margin-left:6px;' }, '⚠ 与 ' + conflicts.join(',') + ' 冲突');
					} else if (strongNb) {
						statusEl = E('span', { 'style': 'color:#ef6c00;font-weight:600;margin-left:6px;' }, '邻区干扰 CH' + strongNb.channel + '(' + strongNb.signal + 'dBm)');
					} else {
						statusEl = E('span', { 'style': 'color:#2e7d32;margin-left:6px;' }, '无冲突');
					}

					return E('div', { 'style': 'line-height:1.45;' }, [
						E('span', {}, r.ifname + ' (' + band.toUpperCase() + '): '),
						E('strong', {}, 'CH' + (r.channel || '-')),
						E('span', { 'style': 'color:#555;' }, ' [' + (chList.length ? chList.join(',') : '-') + '] · ' + bwLabel + ' · ' + (r.txpower || 0) + 'dBm' + bStr),
						statusEl
					]);
				});
				if (!radioNodes.length) radioNodes = [E('span', {}, '-')];
			}
			var hw = ap.hw_offload || {};

			var sendCtrl = function(act, label, extra) {
				var fname = (extra && extra.file) ? extra.file : '';
				var keepCfg = (extra && extra.keep_config === false) ? false : true;
				callApAction(ap.mac, act, fname, keepCfg).then(function(res) {
					if (res && res.ok) {
						ui.addNotification(null, E('p', _('已向 %s 下发「%s」指令（将在下次心跳执行）').format(ap.hostname || ap.mac, label)), 'info');
						callGetStatus().then(function(nst) {
							if (nst) self.renderStatus(nst, box);
						});
					} else {
						ui.addNotification(null, E('p', _('指令下发失败: ') + ((res && res.error) || 'unknown')), 'error');
					}
				}).catch(function(err) {
					ui.addNotification(null, E('p', _('请求异常: ') + (err && err.message ? err.message : err)), 'error');
				});
			};

			var hasIp = !!(ap.ip && ap.ip !== '-');
			var ctrlBtns = E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:4px;max-width:280px;' }, [
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button-neutral',
					'disabled': hasIp ? null : 'disabled',
					'click': function() {
						if (!hasIp) return;
						var pw = uci.get('wrt_ac', 'global', 'ap_root_password') || '';
						if (pw) {
							var f = document.createElement('form');
							f.method = 'POST';
							f.action = 'http://' + ap.ip + '/cgi-bin/luci';
							f.target = '_blank';
							f.style.display = 'none';
							var u = document.createElement('input');
							u.type = 'hidden'; u.name = 'luci_username'; u.value = 'root';
							var p = document.createElement('input');
							p.type = 'hidden'; p.name = 'luci_password'; p.value = pw;
							f.appendChild(u); f.appendChild(p);
							document.body.appendChild(f);
							f.submit();
							document.body.removeChild(f);
						} else {
							window.open('http://' + ap.ip + '/', '_blank', 'noopener,noreferrer');
						}
					}
				}, _('WebUI')),
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button-neutral',
					'disabled': hasIp ? null : 'disabled',
					'click': function() {
						if (!hasIp) return;
						var url = window.location.protocol + '//' + window.location.hostname + ':7682/?arg=' + encodeURIComponent(ap.ip);
						window.open(url, '_blank', 'noopener,noreferrer');
					}
				}, _('SSH')),
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button-neutral',
					'click': function() {
						var inp = E('input', {
							'type': 'text',
							'class': 'cbi-input-text',
							'style': 'width:100%;',
							'value': ap.hostname || ''
						});
						ui.showModal(_('指定 AP 主机名'), [
							E('p', {}, _('为瘦 AP「%s」设置主机名（仅支持字母、数字、- 和 _，下发后自动生效并持久化）：').format(ap.mac)),
							E('div', { 'style': 'margin:8px 0;' }, inp),
							E('div', { 'class': 'right' }, [
								E('button', { 'type': 'button', 'class': 'btn', 'click': ui.hideModal }, _('取消')),
								' ',
								E('button', {
									'type': 'button',
									'class': 'btn cbi-button-positive',
									'click': function() {
										var val = (inp.value || '').trim();
										callSetApName(ap.mac, val).then(function(res) {
											if (res && res.ok) {
												ui.hideModal();
												ui.addNotification(null, E('p', _('已指定 %s 主机名为 %s，将在下次心跳生效').format(ap.mac, res.hostname)), 'info');
												callGetStatus().then(function(nst) { if (nst) self.renderStatus(nst, box); });
											} else {
												ui.addNotification(null, E('p', _('设置失败: ') + ((res && res.error) || 'unknown')), 'error');
											}
										});
									}
								}, _('保存并下发'))
							])
						]);
					}
				}, _('改名')),
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button-action',
					'click': function() {
						var fws = st.firmwares || [];
						if (!fws.length) {
							ui.addNotification(null, E('p', _('请先在下方「AP 固件仓库」上传固件文件后再执行升级。')), 'warning');
							return;
						}
						var matchedCount = 0;
						var firstValid = '';
						var opts = fws.map(function(f) {
							var mb = (f.size / (1024 * 1024)).toFixed(2);
							var chk = checkFwMatch(ap, f);
							var label = f.name + ' (' + mb + ' MB · ' + chk.fwModel + ')';
							if (chk.ok) {
								matchedCount++;
								if (!firstValid) firstValid = f.name;
								return E('option', { 'value': f.name }, '[匹配] ' + label);
							}
							return E('option', { 'value': f.name, 'disabled': 'disabled' }, '[不匹配 · 不可选] ' + label);
						});
						var sel = E('select', { 'class': 'cbi-input-select', 'style': 'width:100%;margin-bottom:8px;' }, opts);
						if (firstValid) sel.value = firstValid;

						var keepChk = E('input', { 'type': 'checkbox', 'checked': true });
						var confirmChk = E('input', { 'type': 'checkbox' });
						var startBtn = E('button', {
							'type': 'button',
							'class': 'btn cbi-button-negative',
							'disabled': 'disabled',
							'click': function() {
								var fwName = sel.value;
								var keep = !!keepChk.checked;
								ui.hideModal();
								sendCtrl('sysupgrade', _('升级固件 ' + fwName), { file: fwName, keep_config: keep });
							}
						}, _('确认升级'));

						confirmChk.addEventListener('change', function() {
							startBtn.disabled = !(matchedCount > 0 && confirmChk.checked);
						});
						if (matchedCount === 0) confirmChk.disabled = true;

						ui.showModal(_('升级瘦 AP 固件'), [
							E('div', { 'style': 'padding:8px 12px;margin-bottom:10px;border-radius:4px;background:' + (matchedCount > 0 ? '#fff8e1' : '#ffebee') + ';border-left:4px solid ' + (matchedCount > 0 ? '#f57c00' : '#c62828') + ';' }, [
								E('div', { 'style': 'font-weight:700;margin-bottom:4px;' }, matchedCount > 0 ? _('升级确认提醒') : _('未检测到匹配的固件')),
								E('div', {}, _('目标 AP：%s (%s) · 当前型号：%s').format(ap.hostname || ap.mac, ap.ip || '-', ap.model || ap.board_name || '未知')),
								E('div', { 'style': 'margin-top:4px;font-size:12px;color:#555;' }, matchedCount > 0
									? _('升级过程中 AP 将校验 SHA256 与硬件镜像签名并自动重启，期间该 AP 无线网络会中断 1~2 分钟，请勿断电。')
									: _('固件仓库中没有与该 AP 型号匹配的固件，型号不匹配的固件已被禁止选择。请先上传对应型号的 *-sysupgrade.itb。'))
							]),
							E('div', { 'style': 'margin:8px 0;' }, sel),
							E('label', { 'style': 'display:flex;align-items:center;gap:6px;margin:8px 0;' }, [
								keepChk,
								E('span', {}, _('保留 AP 当前配置（sysupgrade 默认保留配置）'))
							]),
							E('label', { 'style': 'display:flex;align-items:center;gap:6px;margin:8px 0;font-weight:600;color:#c62828;' }, [
								confirmChk,
								E('span', {}, _('我已确认固件型号与目标 AP 一致，并了解升级期间会断网重启'))
							]),
							E('div', { 'class': 'right' }, [
								E('button', { 'type': 'button', 'class': 'btn', 'click': ui.hideModal }, _('取消')),
								' ',
								startBtn
							])
						]);
					}
				}, _('升级')),
				' ',
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button-negative',
					'click': function() {
						ui.showModal(_('确认重启 AP'), [
							E('p', {}, _('确定要重启瘦 AP「%s (%s)」吗？重启期间该 AP 下的无线终端会短暂断开。').format(ap.hostname || ap.mac, ap.ip || '-')),
							E('div', { 'class': 'right' }, [
								E('button', { 'type': 'button', 'class': 'btn', 'click': ui.hideModal }, _('取消')),
								' ',
								E('button', {
									'type': 'button',
									'class': 'btn cbi-button-negative',
									'click': function() {
										ui.hideModal();
										sendCtrl('reboot', _('重启 AP'));
									}
								}, _('确认重启'))
							])
						]);
					}
				}, _('重启')),
				E('button', {
					'type': 'button',
					'class': 'btn cbi-button-negative',
					'click': function() {
						ui.showModal(_('确认删除 AP 记录'), [
							E('p', {}, _('确定要从 AC 列表中删除「%s (%s)」吗？如果该 AP 仍在线，下次心跳时会重新注册上线。').format(ap.hostname || ap.mac, ap.mac)),
							E('div', { 'class': 'right' }, [
								E('button', { 'type': 'button', 'class': 'btn', 'click': ui.hideModal }, _('取消')),
								' ',
								E('button', {
									'type': 'button',
									'class': 'btn cbi-button-negative',
									'click': function() {
										ui.hideModal();
										callDeleteAp(ap.mac).then(function(res) {
											if (res && res.ok) {
												ui.addNotification(null, E('p', _('已删除 AP 记录：') + (ap.hostname || ap.mac)), 'info');
												callGetStatus().then(function(nst) { if (nst) self.renderStatus(nst, box); });
											} else {
												ui.addNotification(null, E('p', _('删除失败: ') + ((res && res.error) || 'unknown')), 'error');
											}
										});
									}
								}, _('确认删除'))
							])
						]);
					}
				}, _('删除'))
			]);

			apRows.push(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, [
					E('strong', {}, ap.hostname || ap.mac),
					E('div', { 'style': 'font-size:11px;color:#888;' }, ap.mac + ' · ' + (ap.model || 'Fit-AP'))
				]),
				E('td', { 'class': 'td' }, [
					E('div', {}, ap.ip || '-'),
					(ap.online && ap.uplink_speed > 0) ? E('div', {
						'style': 'font-size:11px;font-weight:600;color:' + (ap.uplink_speed >= 2500 ? '#1565c0' : '#555') + ';'
					}, '上联 ' + (ap.uplink_speed >= 1000 ? (ap.uplink_speed / 1000) + 'G' : ap.uplink_speed + 'M') + (ap.uplink_port ? (' · ' + ap.uplink_port) : '')) : ''
				]),
				E('td', { 'class': 'td' }, E('span', {
					'style': 'font-weight:600;color:' + (ap.online ? '#2e7d32' : '#c62828')
				}, (ap.online ? '在线' : '离线') + (ap.adopted ? ' · 已纳管' : ' · 待批准'))),
				E('td', { 'class': 'td' }, fmtHwOffload(hw)),
				E('td', { 'class': 'td' }, radioNodes),
				E('td', { 'class': 'td' }, String(ap.clients_count || 0)),
				E('td', { 'class': 'td', 'title': ap.fw_desc || '' }, [
					E('div', { 'style': 'font-weight:600;' }, ap.fw_ver || '-'),
					(ap.desired && ap.desired.rev) ? E('div', { 'style': 'font-size:11px;color:#888;' }, '配置 ' + String(ap.desired.rev).slice(0, 6)) : ''
				]),
				E('td', { 'class': 'td' }, ctrlBtns)
			]));
		});
		if (!aps.length) {
			apRows.push(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'colspan': '8', 'style': 'color:#888;' },
					_('暂无已上线瘦 AP。将刷好 Fit-AP 固件的设备接入 LAN 口后，会自动向本机 /cgi-bin/wrt-ac 注册上线。'))
			]));
		}
		box.appendChild(E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, _('瘦 AP 纳管列表 (共 %d 台)').format(aps.length)),
			E('table', { 'class': 'table' }, apRows)
		]));

		// Firmware repository section
		var fws = st.firmwares || [];
		var uploadFwBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button-action',
			'style': 'margin-bottom:8px;',
			'click': function(ev) {
				ui.uploadFile('/tmp/firmware.bin', ev.target).then(function(res) {
					var fname = (res && res.name) ? res.name : 'ap-firmware.itb';
					return callStageFirmware(fname).then(function(sr) {
						if (sr && sr.ok) {
							ui.addNotification(null, E('p', _('固件「%s」已上传到 AC（%.2f MB），可在上方 AP 列表点击「升级」下发。').format(sr.filename, (sr.size || 0) / (1024 * 1024))), 'info');
							callGetStatus().then(function(nst) { if (nst) self.renderStatus(nst, box); });
						} else {
							ui.addNotification(null, E('p', _('固件暂存失败: ') + ((sr && sr.error) || 'unknown')), 'error');
						}
					});
				}).catch(function(err) {
					if (err && err.message && err.message !== 'Upload has been cancelled') {
						ui.addNotification(null, E('p', _('上传失败: ') + err.message), 'error');
					}
				});
			}
		}, _('上传 AP 固件到 AC'));

		var fwRows = [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('固件文件名')),
				E('th', { 'class': 'th' }, _('识别型号')),
				E('th', { 'class': 'th' }, _('大小')),
				E('th', { 'class': 'th' }, _('操作'))
			])
		];
		fws.forEach(function(fw) {
			fwRows.push(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, fw.name),
				E('td', { 'class': 'td' }, fw.target_hint || detectModelToken(fw.name) || '未识别'),
				E('td', { 'class': 'td' }, (fw.size / (1024 * 1024)).toFixed(2) + ' MB'),
				E('td', { 'class': 'td' }, E('button', {
					'type': 'button',
					'class': 'btn cbi-button-negative',
					'click': function() {
						callDeleteFirmware(fw.name).then(function() {
							callGetStatus().then(function(nst) { if (nst) self.renderStatus(nst, box); });
						});
					}
				}, _('删除')))
			]));
		});
		if (!fws.length) {
			fwRows.push(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'colspan': '4', 'style': 'color:#888;' }, _('AC 暂存区暂无固件文件，点击上方按钮上传 *-sysupgrade.itb 后即可对任意 AP 下发升级。'))
			]));
		}
		box.appendChild(E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, _('AP 固件仓库 (统一升级)')),
			uploadFwBtn,
			E('table', { 'class': 'table' }, fwRows)
		]));

		// Wireless clients table
		var cls = st.clients || [];
		if (cls.length) {
			var cRows = [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, _('终端 MAC')),
					E('th', { 'class': 'th' }, _('接入 AP')),
					E('th', { 'class': 'th' }, _('SSID / 信道')),
					E('th', { 'class': 'th' }, _('信号 RSSI')),
					E('th', { 'class': 'th' }, _('协商速率 (下行 / 上行)')),
					E('th', { 'class': 'th' }, _('漫游评估'))
				])
			];
			var fmtRate = function(kbps) {
				kbps = +kbps || 0;
				if (kbps <= 0) return '-';
				return (kbps >= 1000) ? (Math.round(kbps / 1000) + ' Mbps') : (kbps + ' kbps');
			};
			cls.forEach(function(cl) {
				var rateTxt = '↓ ' + fmtRate(cl.tx_rate) + ' / ↑ ' + fmtRate(cl.rx_rate);
				cRows.push(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, cl.mac),
					E('td', { 'class': 'td' }, cl.ap_name || cl.ap_mac),
					E('td', { 'class': 'td' }, (cl.ssid || '-') + ' (CH' + (cl.channel || '-') + ')'),
					E('td', { 'class': 'td' }, (cl.rssi || 0) + ' dBm'),
					E('td', { 'class': 'td', 'style': 'font-variant-numeric:tabular-nums;' }, rateTxt),
					E('td', { 'class': 'td' }, E('span', {
						'style': 'font-weight:600;color:' + (cl.roam_hint === '建议漫游' ? '#ef6c00' : '#2e7d32')
					}, cl.roam_hint || '-'))
				]));
			});
			box.appendChild(E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, _('全网无线终端与漫游评估 (%d 台)').format(cls.length)),
				E('table', { 'class': 'table' }, cRows)
			]));
		}

		// Recent AC events
		var evs = st.events || [];
		if (evs.length) {
			var evRows = [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, _('时间')),
					E('th', { 'class': 'th' }, _('类型')),
					E('th', { 'class': 'th' }, _('AC 决策详情'))
				])
			];
			evs.slice(0, 12).forEach(function(ev) {
				evRows.push(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, fmtTs(ev.ts)),
					E('td', { 'class': 'td' }, ev.kind || '-'),
					E('td', { 'class': 'td' }, ev.msg || '-')
				]));
			});
			box.appendChild(E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, _('AC 自动调频与漫游决策日志')),
				E('table', { 'class': 'table' }, evRows)
			]));
		}
	},

	render: function(data) {
		var self = this;
		var st = data[1] || {};
		var statusBox = E('div', {});
		this.renderStatus(st, statusBox);

		var dcaBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button-action',
			'click': function(ev) {
				ev.target.disabled = true;
				callRecalcDca().then(function(res) {
					ev.target.disabled = false;
					self.renderStatus(res, statusBox);
					ui.addNotification(null, E('p', _('已完成全网信道重算并更新下发计划')), 'info');
				}).catch(function() { ev.target.disabled = false; });
			}
		}, _('立即重算自动调频 (DCA)'));

		var pushBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button-positive',
			'style': 'margin-left:8px;',
			'click': function(ev) {
				ev.target.disabled = true;
				callPushConfig().then(function(res) {
					ev.target.disabled = false;
					self.renderStatus(res, statusBox);
					ui.addNotification(null, E('p', _('已生成最新无线配置并标记下发给所有在线瘦 AP')), 'info');
				}).catch(function() { ev.target.disabled = false; });
			}
		}, _('立即下发全网配置'));

		poll.add(function() {
			return L.resolveDefault(callGetStatus(), null).then(function(res) {
				if (res) self.renderStatus(res, statusBox);
			});
		}, 10);

		return E('div', {}, [
			E('div', { 'style': 'margin-bottom:12px;' }, [ dcaBtn, pushBtn ]),
			statusBox
		]);
	}
});
