// Host half of the bundle: this plugin only contributes a browser UI, so there is nothing to register on the Host.
// Kept as an empty apply() because the package "exports" field points its "." entry here.
// 创建日期（按会话创建时间筛选）尚未实现；三条候选改法与影响评估见 README.md「创建日期（未实现）」一节。
// 若走首选方案（插件 Host 半边注册投影、init(header) 取 header.createdAt），实现入口就在这个文件的 apply() 里。
export function apply() {}
