const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// expo-sqlite 的 web 实现（wa-sqlite）以 import 方式加载 .wasm，
// 需要让 Metro 把 wasm 当作可打包资源处理。
config.resolver.assetExts = [...new Set([...config.resolver.assetExts, 'wasm'])];

module.exports = config;
