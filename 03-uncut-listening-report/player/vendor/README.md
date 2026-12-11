# vendor

`three/` 是 [three.js](https://github.com/mrdoob/three.js) r180 里 3D 星图用到的几个文件（核心库和 `examples/jsm` 里的后期处理：EffectComposer、UnrealBloomPass、ShaderPass、OutputPass 及其依赖），原样拷贝，没有改动。MIT 许可，见 `three/LICENSE`。

辉光的模糊核不在这里改：`stage3d.js` 建好 UnrealBloomPass 之后，把它的模糊系数换成真高斯（原版在 1σ 截断，亮星的光晕是方的）。
