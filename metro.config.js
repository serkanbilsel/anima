const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// 3D head model
config.resolver.assetExts.push('glb', 'gguf', 'vrm');

module.exports = config;
