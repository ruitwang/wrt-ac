'use strict';
'require view';
'require rpc';
'require ui';
'require poll';

var callGetStatus = rpc.declare({
	object: 'luci.wrt-ac',
	method: 'get_status',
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

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: function() {
		return L.resolveDefault(callGetStatus(), { ok: false });
	},

	renderHeatmap: function(st, container) {
		var self = this;
		container.innerHTML = '';
		var fp = (st && st.floorplan) ? st.floorplan : {};
		var layout = fp.layout || {};
		if (!layout.width_m) layout.width_m = 12.0;
		if (!layout.n_2g) layout.n_2g = 2.7;
		if (!layout.n_5g) layout.n_5g = 3.1;
		if (!layout.ap_pos) layout.ap_pos = {};
		if (!layout.walls) layout.walls = [];

		var aps = st.aps || [];
		var ownedBssids = {};
		aps.forEach(function(a) {
			(a.radios || []).forEach(function(r) {
				if (r.bssid && r.bssid !== '-') ownedBssids[String(r.bssid).toLowerCase()] = a.mac;
			});
		});

		var state = {
			viewMode: '2d',
			yaw: 0.28,
			pitch: 0.68,
			zoom: 1.0,
			orbitDrag: null,
			mode: 'view',
			band: '5g',
			selectedAp: aps.length ? aps[0].mac : '',
			dragStart: null,
			dragEnd: null,
			img: null,
			imgLoaded: false
		};

		var WALL_LOSS = { brick: 8, concrete: 15, glass: 4 };
		var WALL_COLOR = { brick: '#d84315', concrete: '#37474f', glass: '#0288d1' };

		function segIntersects(ax, ay, bx, by, cx, cy, dx, dy) {
			var den = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
			if (Math.abs(den) < 1e-9) return false;
			var t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / den;
			var u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / den;
			return t > 0.001 && t < 0.999 && u > 0.001 && u < 0.999;
		}

		function countWallLoss(x1, y1, x2, y2) {
			var loss = 0, cnt = 0;
			(layout.walls || []).forEach(function(w) {
				if (segIntersects(x1, y1, x2, y2, w.x1, w.y1, w.x2, w.y2)) {
					loss += WALL_LOSS[w.type || 'brick'] || 8;
					cnt++;
				}
			});
			return { loss: loss, count: cnt };
		}

		function evalPoint(nx, ny, band, cw, ch) {
			var wM = +layout.width_m || 12.0;
			var hM = wM * (ch / cw);
			var l0 = (band === '2g') ? 40.0 : 47.0;
			var nExp = (band === '2g') ? (+layout.n_2g || 2.7) : (+layout.n_5g || 3.1);
			var bestRssi = -120, bestAp = null, bestWalls = 0;
			aps.forEach(function(ap) {
				if (!ap.online) return;
				var pos = layout.ap_pos[ap.mac];
				if (!pos) return;
				var dx = (nx - pos.x) * wM;
				var dy = (ny - pos.y) * hM;
				var apZ = (pos.z != null) ? (+pos.z) : 1.0;
				var dz = apZ - 1.1;
				var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
				if (dist < 0.6) dist = 0.6;
				var txp = 20;
				(ap.radios || []).forEach(function(r) {
					var rb = (r.channel >= 1 && r.channel <= 14) ? '2g' : '5g';
					if (rb === band && r.txpower) txp = +r.txpower;
				});
				var wl = countWallLoss(pos.x, pos.y, nx, ny);
				var rssi = txp - l0 - 10 * nExp * Math.log10(dist) - wl.loss;
				if (rssi > bestRssi) {
					bestRssi = rssi;
					bestAp = ap;
					bestWalls = wl.count;
				}
			});
			return { rssi: bestRssi, ap: bestAp, walls: bestWalls };
		}

		function rssiColor(rssi) {
			if (rssi >= -52) return [46, 125, 50, 125];
			if (rssi >= -62) return [102, 187, 106, 115];
			if (rssi >= -70) return [255, 202, 40, 110];
			if (rssi >= -78) return [255, 112, 67, 115];
			if (rssi >= -88) return [211, 47, 47, 115];
			return [120, 120, 120, 45];
		}

		var canvas = E('canvas', {
			'width': 920,
			'height': 560,
			'style': 'max-width:100%;border:1px solid #ccc;border-radius:6px;cursor:crosshair;background:#fafafa;display:block;'
		});
		var hoverInfo = E('div', { 'style': 'margin-top:6px;font-size:12px;color:#444;min-height:18px;' },
			_('提示：先在上方选择「点击放置 AP」并在图上点击标记 AP 位置，再用「拖动绘制砖墙」画出主要墙体。'));
		var calInfo = E('div', { 'style': 'margin-top:4px;font-size:12px;color:#1565c0;' });

		function buildFloorCanvas(W, H) {
			var fc = document.createElement('canvas');
			fc.width = W;
			fc.height = H;
			var fctx = fc.getContext('2d');
			if (state.img && state.imgLoaded) {
				fctx.drawImage(state.img, 0, 0, W, H);
			} else {
				fctx.fillStyle = '#f8f9fa';
				fctx.fillRect(0, 0, W, H);
				fctx.strokeStyle = '#e0e0e0';
				fctx.lineWidth = 1;
				for (var gx = 0; gx <= W; gx += 40) {
					fctx.beginPath(); fctx.moveTo(gx, 0); fctx.lineTo(gx, H); fctx.stroke();
				}
				for (var gy = 0; gy <= H; gy += 40) {
					fctx.beginPath(); fctx.moveTo(0, gy); fctx.lineTo(W, gy); fctx.stroke();
				}
				fctx.fillStyle = '#999';
				fctx.font = '13px sans-serif';
				fctx.fillText(_('未上传房型图（当前为示意网格，可直接标点预览，或点击上方上传 PNG/JPG 房型图）'), 16, 26);
			}

			var hasPlaced = aps.some(function(a) { return !!layout.ap_pos[a.mac]; });
			if (hasPlaced) {
				var step = 6;
				var off = document.createElement('canvas');
				off.width = Math.ceil(W / step);
				off.height = Math.ceil(H / step);
				var octx = off.getContext('2d');
				var imgd = octx.createImageData(off.width, off.height);
				var d = imgd.data;
				for (var py = 0; py < off.height; py++) {
					var ny = (py + 0.5) / off.height;
					for (var px = 0; px < off.width; px++) {
						var nx = (px + 0.5) / off.width;
						var res = evalPoint(nx, ny, state.band, W, H);
						var col = rssiColor(res.rssi);
						var idx = (py * off.width + px) * 4;
						d[idx] = col[0]; d[idx + 1] = col[1]; d[idx + 2] = col[2]; d[idx + 3] = col[3];
					}
				}
				octx.putImageData(imgd, 0, 0);
				fctx.save();
				fctx.imageSmoothingEnabled = true;
				fctx.drawImage(off, 0, 0, W, H);
				fctx.restore();
			}
			return fc;
		}

		function proj3d(nx, ny, zM, W, H) {
			var wM = +layout.width_m || 12.0;
			var hM = wM * (H / W);
			var wx = (nx - 0.5) * wM;
			var wy = (0.5 - ny) * hM;
			var wz = zM;
			var cy = Math.cos(state.yaw), sy = Math.sin(state.yaw);
			var cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
			var rx = wx * cy - wy * sy;
			var ry = wx * sy + wy * cy;
			var camDist = Math.max(wM, hM) * 1.6;
			var dist = camDist + ry * cp - wz * sp;
			if (dist < 1.0) dist = 1.0;
			var up = ry * sp + wz * cp;
			var scale = ((Math.min(W, H) * 0.98) / dist) * (state.zoom || 1.0);
			return {
				sx: W * 0.5 + rx * scale,
				sy: H * 0.56 - up * scale,
				depth: dist
			};
		}

		function draw3D() {
			var ctx = canvas.getContext('2d');
			var W = canvas.width, H = canvas.height;
			ctx.clearRect(0, 0, W, H);
			ctx.fillStyle = '#1b222c';
			ctx.fillRect(0, 0, W, H);

			var fc = buildFloorCanvas(W, H);
			var slices = 36;
			for (var iy = 0; iy < slices; iy++) {
				var v0 = iy / slices, v1 = (iy + 1) / slices;
				for (var ix = 0; ix < slices; ix++) {
					var u0 = ix / slices, u1 = (ix + 1) / slices;
					var p0 = proj3d(u0, v0, 0, W, H);
					var p1 = proj3d(u1, v0, 0, W, H);
					var p2 = proj3d(u0, v1, 0, W, H);
					var sx = u0 * W, sy = v0 * H, sw = (u1 - u0) * W, sh = (v1 - v0) * H;
					var ax = (p1.sx - p0.sx) / sw, bx = (p1.sy - p0.sy) / sw;
					var cx = (p2.sx - p0.sx) / sh, dy = (p2.sy - p0.sy) / sh;
					ctx.save();
					ctx.beginPath();
					ctx.moveTo(p0.sx, p0.sy);
					ctx.lineTo(p1.sx, p1.sy);
					var p3 = proj3d(u1, v1, 0, W, H);
					ctx.lineTo(p3.sx, p3.sy);
					ctx.lineTo(p2.sx, p2.sy);
					ctx.closePath();
					ctx.clip();
					ctx.setTransform(ax, bx, cx, dy, p0.sx - ax * sx - cx * sy, p0.sy - bx * sx - dy * sy);
					ctx.drawImage(fc, 0, 0);
					ctx.restore();
				}
			}

			// Painter's algorithm for 3D extruded walls + 3D spherical coverage domes + AP markers
			var drawables = [];
			var wallH = 2.7;
			(layout.walls || []).forEach(function(w) {
				var mx = (w.x1 + w.x2) * 0.5, my = (w.y1 + w.y2) * 0.5;
				var mp = proj3d(mx, my, wallH * 0.5, W, H);
				drawables.push({ depth: mp.depth, kind: 'wall', w: w });
			});

			var wM = +layout.width_m || 12.0;
			var hM = wM * (H / W);
			var l0 = (state.band === '2g') ? 40.0 : 47.0;
			var nExp = (state.band === '2g') ? (+layout.n_2g || 2.7) : (+layout.n_5g || 3.1);
			var shells = [
				{ target: -67, fill: 'rgba(102,187,106,0.12)', stroke: 'rgba(129,199,132,0.38)' },
				{ target: -55, fill: 'rgba(46,125,50,0.20)', stroke: 'rgba(105,240,174,0.55)' }
			];

			aps.forEach(function(ap) {
				var pos = layout.ap_pos[ap.mac];
				if (!pos) return;
				var az = (pos.z != null) ? (+pos.z) : 1.0;
				var mp = proj3d(pos.x, pos.y, az, W, H);
				drawables.push({ depth: mp.depth - 0.05, kind: 'ap', ap: ap, pos: pos, z: az });

				if (!ap.online) return;
				var txp = 20;
				(ap.radios || []).forEach(function(r) {
					var rb = (r.channel >= 1 && r.channel <= 14) ? '2g' : '5g';
					if (rb === state.band && r.txpower) txp = +r.txpower;
				});

				// Build smooth 3D volumetric sphere glow + smooth latitude/meridian contour rings
				var r67 = Math.max(0.8, Math.min(wM * 0.85, Math.pow(10, (txp - l0 + 67) / (10 * nExp))));
				var r55 = Math.max(0.5, Math.min(r67 * 0.8, Math.pow(10, (txp - l0 + 55) / (10 * nExp))));
				drawables.push({ depth: mp.depth + 0.05, kind: 'glow', pos: pos, z: az, r67: r67, r55: r55 });

				[
					{ target: -67, rBase: r67, color: 'rgba(129,199,132,0.55)', dash: [4, 3] },
					{ target: -55, rBase: r55, color: 'rgba(105,240,174,0.80)', dash: [] }
				].forEach(function(sh) {
					var nPhi = 72;
					function smoothRadii(arr, passes) {
						var cur = arr.slice();
						for (var ps = 0; ps < passes; ps++) {
							var nxt = new Array(cur.length);
							for (var i = 0; i < cur.length; i++) {
								var prev = cur[(i - 1 + cur.length) % cur.length];
								var mid = cur[i];
								var after = cur[(i + 1) % cur.length];
								nxt[i] = prev * 0.25 + mid * 0.5 + after * 0.25;
							}
							cur = nxt;
						}
						return cur;
					}
					// Smooth equatorial ring at AP height + lower ring near floor
					[0, -0.45].forEach(function(elFrac) {
						var el = elFrac * (Math.PI * 0.5);
						var rawR = [];
						for (var ip = 0; ip < nPhi; ip++) {
							var ang = (ip / nPhi) * Math.PI * 2;
							var ux = Math.cos(el) * Math.cos(ang);
							var uy = Math.cos(el) * Math.sin(ang);
							var endX = pos.x + (ux * sh.rBase) / wM;
							var endY = pos.y + (uy * sh.rBase) / hM;
							var wl = countWallLoss(pos.x, pos.y, endX, endY);
							var rEff = Math.pow(10, (txp - l0 - wl.loss - sh.target) / (10 * nExp));
							rawR.push(Math.max(0.5, Math.min(sh.rBase, rEff)));
						}
						var smR = smoothRadii(rawR, 4);
						var ringPts = [];
						var avgD = 0;
						for (var ip = 0; ip < nPhi; ip++) {
							var ang = (ip / nPhi) * Math.PI * 2;
							var ux = Math.cos(el) * Math.cos(ang);
							var uy = Math.cos(el) * Math.sin(ang);
							var uz = Math.sin(el);
							var rEff = smR[ip];
							var px = Math.max(0, Math.min(1, pos.x + (ux * rEff) / wM));
							var py = Math.max(0, Math.min(1, pos.y + (uy * rEff) / hM));
							var pz = Math.max(0.05, Math.min(3.3, az + uz * rEff));
							var pt = proj3d(px, py, pz, W, H);
							ringPts.push(pt);
							avgD += pt.depth;
						}
						drawables.push({
							depth: avgD / nPhi,
							kind: 'ring',
							pts: ringPts,
							closed: true,
							color: sh.color,
							dash: sh.dash
						});
					});
					// Two smooth vertical meridian arcs to convey 3D dome volume
					[0, Math.PI * 0.5].forEach(function(azAng) {
						var nEl = 32;
						var rawElR = [];
						for (var it = 0; it <= nEl; it++) {
							var el = -Math.PI * 0.35 + (it / nEl) * (Math.PI * 1.70);
							var ux = Math.cos(el) * Math.cos(azAng);
							var uy = Math.cos(el) * Math.sin(azAng);
							var endX = pos.x + (ux * sh.rBase) / wM;
							var endY = pos.y + (uy * sh.rBase) / hM;
							var wl = countWallLoss(pos.x, pos.y, endX, endY);
							var rEff = Math.pow(10, (txp - l0 - wl.loss - sh.target) / (10 * nExp));
							rawElR.push(Math.max(0.5, Math.min(sh.rBase, rEff)));
						}
						for (var ps = 0; ps < 3; ps++) {
							var nxtEl = rawElR.slice();
							for (var it = 1; it < nEl; it++) {
								nxtEl[it] = rawElR[it - 1] * 0.25 + rawElR[it] * 0.5 + rawElR[it + 1] * 0.25;
							}
							rawElR = nxtEl;
						}
						var arcPts = [];
						var avgD = 0;
						for (var it = 0; it <= nEl; it++) {
							var el = -Math.PI * 0.35 + (it / nEl) * (Math.PI * 1.70);
							var ux = Math.cos(el) * Math.cos(azAng);
							var uy = Math.cos(el) * Math.sin(azAng);
							var uz = Math.sin(el);
							var rEff = rawElR[it];
							var px = Math.max(0, Math.min(1, pos.x + (ux * rEff) / wM));
							var py = Math.max(0, Math.min(1, pos.y + (uy * rEff) / hM));
							var pz = Math.max(0.05, Math.min(3.3, az + uz * rEff));
							var pt = proj3d(px, py, pz, W, H);
							arcPts.push(pt);
							avgD += pt.depth;
						}
						drawables.push({
							depth: avgD / arcPts.length,
							kind: 'ring',
							pts: arcPts,
							closed: false,
							color: sh.color,
							dash: sh.dash
						});
					});
				});
			});
			drawables.sort(function(a, b) { return b.depth - a.depth; });

			drawables.forEach(function(it) {
				if (it.kind === 'glow') {
					var cPt = proj3d(it.pos.x, it.pos.y, it.z, W, H);
					var rPt = proj3d(Math.min(1, it.pos.x + it.r67 / wM), it.pos.y, it.z, W, H);
					var rPx = Math.max(24, Math.hypot(rPt.sx - cPt.sx, rPt.sy - cPt.sy));
					var grad = ctx.createRadialGradient(cPt.sx, cPt.sy, 2, cPt.sx, cPt.sy, rPx);
					grad.addColorStop(0, 'rgba(76, 175, 80, 0.36)');
					grad.addColorStop(0.45, 'rgba(102, 187, 106, 0.20)');
					grad.addColorStop(0.8, 'rgba(255, 202, 40, 0.08)');
					grad.addColorStop(1, 'rgba(255, 202, 40, 0)');
					ctx.fillStyle = grad;
					ctx.beginPath();
					ctx.arc(cPt.sx, cPt.sy, rPx, 0, Math.PI * 2);
					ctx.fill();
				} else if (it.kind === 'ring') {
					var pts = it.pts;
					if (pts.length < 2) return;
					ctx.strokeStyle = it.color;
					ctx.lineWidth = 1.4;
					ctx.setLineDash(it.dash || []);
					ctx.beginPath();
					if (it.closed) {
						var mx0 = (pts[pts.length - 1].sx + pts[0].sx) * 0.5;
						var my0 = (pts[pts.length - 1].sy + pts[0].sy) * 0.5;
						ctx.moveTo(mx0, my0);
						for (var i = 0; i < pts.length; i++) {
							var nxt = pts[(i + 1) % pts.length];
							ctx.quadraticCurveTo(pts[i].sx, pts[i].sy, (pts[i].sx + nxt.sx) * 0.5, (pts[i].sy + nxt.sy) * 0.5);
						}
						ctx.closePath();
					} else {
						ctx.moveTo(pts[0].sx, pts[0].sy);
						for (var j = 1; j < pts.length - 1; j++) {
							ctx.quadraticCurveTo(pts[j].sx, pts[j].sy, (pts[j].sx + pts[j + 1].sx) * 0.5, (pts[j].sy + pts[j + 1].sy) * 0.5);
						}
						ctx.lineTo(pts[pts.length - 1].sx, pts[pts.length - 1].sy);
					}
					ctx.stroke();
					ctx.setLineDash([]);
				} else if (it.kind === 'wall') {
					var w = it.w;
					var b1 = proj3d(w.x1, w.y1, 0, W, H);
					var b2 = proj3d(w.x2, w.y2, 0, W, H);
					var t1 = proj3d(w.x1, w.y1, wallH, W, H);
					var t2 = proj3d(w.x2, w.y2, wallH, W, H);
					ctx.fillStyle = (w.type === 'glass') ? 'rgba(2,136,209,0.28)' : (w.type === 'brick' ? 'rgba(216,67,21,0.42)' : 'rgba(55,71,79,0.58)');
					ctx.strokeStyle = (w.type === 'glass') ? 'rgba(129,212,250,0.8)' : 'rgba(255,255,255,0.45)';
					ctx.lineWidth = 1.2;
					ctx.beginPath();
					ctx.moveTo(b1.sx, b1.sy);
					ctx.lineTo(b2.sx, b2.sy);
					ctx.lineTo(t2.sx, t2.sy);
					ctx.lineTo(t1.sx, t1.sy);
					ctx.closePath();
					ctx.fill();
					ctx.stroke();
				} else if (it.kind === 'ap') {
					var pFloor = proj3d(it.pos.x, it.pos.y, 0, W, H);
					var pAp = proj3d(it.pos.x, it.pos.y, it.z, W, H);
					ctx.strokeStyle = 'rgba(255,255,255,0.75)';
					ctx.setLineDash([4, 3]);
					ctx.lineWidth = 1.5;
					ctx.beginPath();
					ctx.moveTo(pFloor.sx, pFloor.sy);
					ctx.lineTo(pAp.sx, pAp.sy);
					ctx.stroke();
					ctx.setLineDash([]);

					ctx.fillStyle = 'rgba(255,255,255,0.5)';
					ctx.beginPath();
					ctx.arc(pFloor.sx, pFloor.sy, 4, 0, Math.PI * 2);
					ctx.fill();

					ctx.fillStyle = it.ap.online ? '#29b6f6' : '#9e9e9e';
					ctx.beginPath();
					ctx.arc(pAp.sx, pAp.sy, 9, 0, Math.PI * 2);
					ctx.fill();
					ctx.strokeStyle = '#fff';
					ctx.lineWidth = 2;
					ctx.stroke();

					var lbl = (it.ap.hostname || it.ap.mac) + ' (' + it.z.toFixed(1) + 'm)';
					ctx.font = 'bold 12px sans-serif';
					var tw = ctx.measureText(lbl).width;
					ctx.fillStyle = 'rgba(0,0,0,0.78)';
					ctx.fillRect(pAp.sx - tw / 2 - 5, pAp.sy - 28, tw + 10, 17);
					ctx.fillStyle = '#fff';
					ctx.fillText(lbl, pAp.sx - tw / 2, pAp.sy - 15);
				}
			});
		}

		function draw() {
			if (state.viewMode === '3d') {
				draw3D();
				return;
			}
			var ctx = canvas.getContext('2d');
			var W = canvas.width, H = canvas.height;
			ctx.clearRect(0, 0, W, H);
			ctx.drawImage(buildFloorCanvas(W, H), 0, 0);

			(layout.walls || []).forEach(function(w) {
				ctx.strokeStyle = WALL_COLOR[w.type || 'brick'] || '#d84315';
				ctx.lineWidth = (w.type === 'concrete') ? 5 : 3;
				ctx.beginPath();
				ctx.moveTo(w.x1 * W, w.y1 * H);
				ctx.lineTo(w.x2 * W, w.y2 * H);
				ctx.stroke();
			});
			if (state.dragStart && state.dragEnd) {
				ctx.strokeStyle = WALL_COLOR[state.mode] || '#d84315';
				ctx.lineWidth = 3;
				ctx.setLineDash([6, 4]);
				ctx.beginPath();
				ctx.moveTo(state.dragStart.x * W, state.dragStart.y * H);
				ctx.lineTo(state.dragEnd.x * W, state.dragEnd.y * H);
				ctx.stroke();
				ctx.setLineDash([]);
			}

			aps.forEach(function(ap) {
				var pos = layout.ap_pos[ap.mac];
				if (!pos) return;
				var ax = pos.x * W, ay = pos.y * H;
				var az = (pos.z != null) ? (+pos.z) : 1.0;
				ctx.fillStyle = ap.online ? '#1565c0' : '#757575';
				ctx.beginPath();
				ctx.arc(ax, ay, 9, 0, Math.PI * 2);
				ctx.fill();
				ctx.strokeStyle = '#fff';
				ctx.lineWidth = 2;
				ctx.stroke();

				var label = (ap.hostname || ap.mac) + ' (' + az.toFixed(1) + 'm)';
				ctx.font = 'bold 12px sans-serif';
				var tw = ctx.measureText(label).width;
				ctx.fillStyle = 'rgba(0,0,0,0.72)';
				ctx.fillRect(ax - tw / 2 - 5, ay - 28, tw + 10, 17);
				ctx.fillStyle = '#fff';
				ctx.fillText(label, ax - tw / 2, ay - 15);
			});
		}

		if (fp.has_image) {
			var img = new Image();
			img.onload = function() {
				state.img = img;
				state.imgLoaded = true;
				var maxW = 920;
				var h = Math.round(maxW * (img.naturalHeight / (img.naturalWidth || 1)));
				if (h < 240) h = 240;
				if (h > 760) h = 760;
				canvas.width = maxW;
				canvas.height = h;
				draw();
			};
			img.src = '/cgi-bin/wrt-ac?action=floorplan&t=' + (fp.ts || Date.now());
		}

		function canvasNorm(ev) {
			var rect = canvas.getBoundingClientRect();
			return {
				x: Math.max(0, Math.min(1, (ev.clientX - rect.left) / (rect.width || 1))),
				y: Math.max(0, Math.min(1, (ev.clientY - rect.top) / (rect.height || 1)))
			};
		}

		canvas.addEventListener('mousedown', function(ev) {
			if (state.viewMode === '3d') {
				state.orbitDrag = { x: ev.clientX, y: ev.clientY, yaw: state.yaw, pitch: state.pitch };
				return;
			}
			if (state.mode === 'view') return;
			var pt = canvasNorm(ev);
			if (state.mode === 'ap') {
				if (!state.selectedAp) return;
				var curZ = (layout.ap_pos[state.selectedAp] && layout.ap_pos[state.selectedAp].z != null) ? layout.ap_pos[state.selectedAp].z : (+apZInp.value || 1.0);
				layout.ap_pos[state.selectedAp] = { x: pt.x, y: pt.y, z: curZ };
				draw();
			} else {
				state.dragStart = pt;
				state.dragEnd = pt;
			}
		});

		canvas.addEventListener('mousemove', function(ev) {
			if (state.viewMode === '3d') {
				if (state.orbitDrag) {
					state.yaw = state.orbitDrag.yaw + (ev.clientX - state.orbitDrag.x) * 0.008;
					state.pitch = Math.max(0.2, Math.min(1.35, state.orbitDrag.pitch + (ev.clientY - state.orbitDrag.y) * 0.006));
					draw();
				}
				return;
			}
			var pt = canvasNorm(ev);
			if (state.dragStart) {
				state.dragEnd = pt;
				draw();
			}
			var res = evalPoint(pt.x, pt.y, state.band, canvas.width, canvas.height);
			if (res.ap) {
				hoverInfo.textContent = _('当前位置预估 (%s)：%d dBm · 最佳 AP：%s · 穿墙 %d 堵')
					.format(state.band.toUpperCase(), Math.round(res.rssi), res.ap.hostname || res.ap.mac, res.walls);
			}
		});

		canvas.addEventListener('mouseup', function(ev) {
			if (state.viewMode === '3d') {
				state.orbitDrag = null;
				return;
			}
			if (!state.dragStart) return;
			var pt = canvasNorm(ev);
			var dx = (pt.x - state.dragStart.x) * canvas.width;
			var dy = (pt.y - state.dragStart.y) * canvas.height;
			if (Math.sqrt(dx * dx + dy * dy) >= 8) {
				layout.walls.push({ x1: state.dragStart.x, y1: state.dragStart.y, x2: pt.x, y2: pt.y, type: state.mode });
			}
			state.dragStart = null;
			state.dragEnd = null;
			draw();
		});

		canvas.addEventListener('wheel', function(ev) {
			if (state.viewMode !== '3d') return;
			ev.preventDefault();
			var factor = (ev.deltaY < 0) ? 1.1 : 0.9;
			state.zoom = Math.max(0.5, Math.min(3.0, (state.zoom || 1.0) * factor));
			draw();
		}, { passive: false });

		var viewSel = E('select', { 'class': 'cbi-input-select', 'style': 'width:auto;font-weight:600;' }, [
			E('option', { 'value': '2d' }, _('2D 俯视编辑')),
			E('option', { 'value': '3d' }, _('3D 立体视图 (可拖拽旋转)'))
		]);
		viewSel.addEventListener('change', function() {
			state.viewMode = viewSel.value;
			canvas.style.cursor = (state.viewMode === '3d') ? 'grab' : 'crosshair';
			hoverInfo.textContent = (state.viewMode === '3d')
				? _('3D 视图：按住鼠标左键拖动可旋转立体视角，滚轮可缩放；各 AP 已按安装高度 (如吊顶 2.8m) 悬浮显示并参与 3D 距离计算。')
				: _('提示：先在上方选择「点击放置 AP」并在图上点击标记 AP 位置，再用「拖动绘制砖墙」画出主要墙体。');
			draw();
		});

		var apZInp = E('input', {
			'type': 'number',
			'class': 'cbi-input-text',
			'style': 'width:64px;',
			'min': '0.2',
			'max': '6.0',
			'step': '0.2',
			'value': String((aps.length && layout.ap_pos[aps[0].mac] && layout.ap_pos[aps[0].mac].z != null) ? layout.ap_pos[aps[0].mac].z : 1.0)
		});
		apZInp.addEventListener('change', function() {
			var v = parseFloat(apZInp.value);
			if (v >= 0.2 && v <= 6.0 && state.selectedAp && layout.ap_pos[state.selectedAp]) {
				layout.ap_pos[state.selectedAp].z = v;
				draw();
			}
		});

		var apSel = E('select', { 'class': 'cbi-input-select', 'style': 'width:auto;' },
			aps.map(function(a) { return E('option', { 'value': a.mac }, a.hostname || a.mac); })
		);
		apSel.addEventListener('change', function() {
			state.selectedAp = apSel.value;
			var p = layout.ap_pos[state.selectedAp];
			apZInp.value = String((p && p.z != null) ? p.z : 1.0);
		});

		var modeSel = E('select', { 'class': 'cbi-input-select', 'style': 'width:auto;' }, [
			E('option', { 'value': 'view' }, _('👀 仅查看 (防误触)')),
			E('option', { 'value': 'ap' }, _('📍 点击放置 AP')),
			E('option', { 'value': 'brick' }, _('🧱 拖动绘制砖墙 (-8dB)')),
			E('option', { 'value': 'concrete' }, _('🏢 拖动绘制承重墙 (-15dB)')),
			E('option', { 'value': 'glass' }, _('🪟 拖动绘制木门/玻璃 (-4dB)'))
		]);
		modeSel.addEventListener('change', function() { state.mode = modeSel.value; });

		var bandSel = E('select', { 'class': 'cbi-input-select', 'style': 'width:auto;' }, [
			E('option', { 'value': '5g' }, '5GHz 覆盖'),
			E('option', { 'value': '2g' }, '2.4GHz 覆盖')
		]);
		bandSel.addEventListener('change', function() { state.band = bandSel.value; draw(); });

		var widthInp = E('input', {
			'type': 'number',
			'class': 'cbi-input-text',
			'style': 'width:70px;',
			'min': '3',
			'max': '100',
			'step': '0.5',
			'value': String(layout.width_m || 12)
		});
		widthInp.addEventListener('change', function() {
			var v = parseFloat(widthInp.value);
			if (v >= 3 && v <= 100) { layout.width_m = v; draw(); }
		});

		var toolbar = E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px;' }, [
			E('button', {
				'type': 'button',
				'class': 'btn cbi-button-action',
				'click': function(ev) {
					ui.uploadFile('/tmp/firmware.bin', ev.target).then(function() {
						return callSaveFloorplan().then(function(r) {
							if (r && r.ok) {
								ui.addNotification(null, E('p', _('房型图已上传保存')), 'info');
								callGetStatus().then(function(nst) {
									if (nst) self.renderHeatmap(nst, container);
								});
							}
						});
					}).catch(function() {});
				}
			}, _('上传房型图')),
			fp.has_image ? E('button', {
				'type': 'button',
				'class': 'btn cbi-button-negative',
				'click': function() {
					callDeleteFloorplan().then(function() {
						callGetStatus().then(function(nst) { if (nst) self.renderHeatmap(nst, container); });
					});
				}
			}, _('删除底图')) : '',
			viewSel,
			modeSel,
			apSel,
			E('span', { 'style': 'font-size:12px;' }, _('高度(米):')),
			apZInp,
			bandSel,
			E('span', { 'style': 'font-size:12px;' }, _('房型总宽(米):')),
			widthInp,
			E('button', {
				'type': 'button',
				'class': 'btn cbi-button-neutral',
				'click': function() {
					if (layout.walls.length) { layout.walls.pop(); draw(); }
				}
			}, _('撤销墙体')),
			E('button', {
				'type': 'button',
				'class': 'btn cbi-button-neutral',
				'click': function() {
					layout.walls = []; draw();
				}
			}, _('清空墙体')),
			E('button', {
				'type': 'button',
				'class': 'btn cbi-button-action',
				'click': function() {
					var samples = [];
					var wM = +layout.width_m || 12.0;
					var hM = wM * (canvas.height / canvas.width);
					aps.forEach(function(apA) {
						var pA = layout.ap_pos[apA.mac];
						if (!pA) return;
						(apA.radios || []).forEach(function(rA) {
							var band = (rA.channel >= 1 && rA.channel <= 14) ? '2g' : '5g';
							if (band !== state.band) return;
							(rA.scan_neighbors || []).forEach(function(nb) {
								var bMac = nb.bssid ? ownedBssids[String(nb.bssid).toLowerCase()] : null;
								if (!bMac || bMac === apA.mac || !layout.ap_pos[bMac]) return;
								var apB = aps.filter(function(x) { return x.mac === bMac; })[0];
								var pB = layout.ap_pos[bMac];
								var dx = (pA.x - pB.x) * wM, dy = (pA.y - pB.y) * hM;
								var dist = Math.sqrt(dx * dx + dy * dy);
								if (dist < 1.0) return;
								var txp = 20;
								if (apB) {
									(apB.radios || []).forEach(function(rb) {
										if (((rb.channel >= 1 && rb.channel <= 14) ? '2g' : '5g') === band && rb.txpower) txp = +rb.txpower;
									});
								}
								var wl = countWallLoss(pA.x, pA.y, pB.x, pB.y);
								var l0 = (band === '2g') ? 40.0 : 47.0;
								var nEst = (txp - l0 - wl.loss - (+nb.signal)) / (10 * Math.log10(dist));
								if (isFinite(nEst)) {
									samples.push({ pair: (apA.hostname || apA.mac) + '↔' + (apB ? apB.hostname : bMac), rssi: nb.signal, dist: dist, walls: wl.count, n: Math.max(2.0, Math.min(4.2, nEst)) });
								}
							});
						});
					});
					if (!samples.length) {
						calInfo.textContent = _('未找到已标点 AP 之间的互听 RSSI（请先在图上标出至少两台 AP 的位置并等待一次扫描）。');
						return;
					}
					var avgN = samples.reduce(function(s, x) { return s + x.n; }, 0) / samples.length;
					if (state.band === '2g') layout.n_2g = +avgN.toFixed(2);
					else layout.n_5g = +avgN.toFixed(2);
					draw();
					calInfo.textContent = _('已按 AP 互听实测校准 (%s)：%s → 路径损耗指数 n = %s')
						.format(state.band.toUpperCase(), samples.map(function(s) {
							return s.pair + ' (' + s.rssi + 'dBm, ' + s.dist.toFixed(1) + 'm, 穿' + s.walls + '墙)';
						}).join('；'), avgN.toFixed(2));
				}
			}, _('实测 RSSI 自动校准')),
			E('button', {
				'type': 'button',
				'class': 'btn cbi-button-positive',
				'click': function() {
					callSaveLayout(JSON.stringify(layout)).then(function(r) {
						if (r && r.ok) ui.addNotification(null, E('p', _('房型图 AP 坐标与墙体布局已保存')), 'info');
					});
				}
			}, _('保存布局')),
			E('a', {
				'class': 'btn',
				'href': L.url('admin', 'services', 'wrt_ac', 'overview')
			}, _('返回 AC 控制器'))
		]);

		var legend = E('div', { 'style': 'display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;font-size:12px;color:#555;' }, [
			E('span', {}, '🟢 ≥ -52dBm 极佳'),
			E('span', {}, '🟩 -52~-62dBm 良好'),
			E('span', {}, '🟨 -62~-70dBm 正常'),
			E('span', {}, '🟧 -70~-78dBm 边缘'),
			E('span', {}, '🟥 < -78dBm 弱/盲区')
		]);

		container.appendChild(E('div', { 'class': 'cbi-section' }, [
			E('h2', {}, _('Wi-Fi 覆盖范围可视化热力图')),
			toolbar,
			canvas,
			legend,
			hoverInfo,
			calInfo
		]));
		draw();

		poll.add(function() {
			return L.resolveDefault(callGetStatus(), null).then(function(nst) {
				if (!nst || !nst.ok) return;
				aps = nst.aps || [];
				ownedBssids = {};
				aps.forEach(function(a) {
					(a.radios || []).forEach(function(r) {
						if (r.bssid && r.bssid !== '-') ownedBssids[String(r.bssid).toLowerCase()] = a.mac;
					});
				});
				if (!state.dragStart && !state.orbitDrag) draw();
			});
		}, 10);
	},

	render: function(st) {
		var box = E('div', {});
		this.renderHeatmap(st || {}, box);
		return box;
	}
});
