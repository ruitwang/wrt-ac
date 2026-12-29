# WRT-AC 控制器独立安装包

> **声明 / Notice**：本项目代码由 AI 生成（AI-generated code），仅供学习与技术交流使用，部署前请自行评估与测试。

适用于 OpenWrt / ImmortalWrt / ZWRT（需使用 `ucode` 版 LuCI）。

## 包含组件
- `etc/config/wrt_ac`：AC 默认配置
- `etc/init.d/wrt-ac`：procd 守护进程启动脚本
- `etc/uci-defaults/99-wrt-ac`：首次初始化与 ttyd Web-SSH 配置
- `usr/libexec/wrt-ac-engine`：AC 核心发现、信道/功率 DCA 与固件下发引擎
- `usr/libexec/wrt-ac-ssh`：AP 免密/快捷 Web-SSH 入口
- `usr/libexec/rpcd/luci.wrt-ac`、`vantage.collector`：RPCD 后端接口
- `usr/share/luci/menu.d/luci-app-wrt-ac.json`、`usr/share/rpcd/acl.d/luci-app-wrt-ac.json`：LuCI 菜单与权限
- `www/cgi-bin/wrt-ac`：固件/平面图上传与下载 CGI
- `www/luci-static/resources/view/services/wrt-ac*.js`：LuCI 前端界面（含热力图与设置页）

## 依赖要求
目标路由器需已安装：
- `ucode`、`ucode-mod-fs`、`ucode-mod-ubus`、`ucode-mod-uci`
- `rpcd`、`uhttpd`
- （可选）`ttyd`：用于在 AC 页面直接打开 AP Web-SSH（端口 `7682`）

## 安装方法
将 `wrt-ac.tar.gz` 上传到路由器 `/tmp` 后执行：

```sh
cd /tmp
tar -xzf wrt-ac.tar.gz
cd wrt-ac
sh install.sh
```

## 卸载方法
```sh
cd /tmp/wrt-ac
sh uninstall.sh
```
