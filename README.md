# HDL 中文悬停

给正在学 FPGA 的人，用鼠标悬停查看 Verilog / SystemVerilog 的常用内置语法。中文说明、关键字补全和代码模板都内置在插件里，无需联网，不发送源代码，基础提示不运行外部工具，不替换 Slang 或 Verible。

## 可视化配置 GAO 探针

在 HDL → GAO 调试 → 可视化探针配置中选择 .v、.sv 或 .rao。也可以右键 RTL 编辑器或 .rao 文件。HDL 工程文件里单击 .rao 进入配置，右键该文件仍可直接采集或启动官方分析仪。

1. 选模块和单比特采样时钟，在信号树搜索、勾选信号。展开总线可选单个位。参数化总线可手动加入，例如 data[7:0]。更换模块会清空当前选择。
2. 选触发信号、上升沿、下降沿或双边沿，设置采样深度。滑块、快捷按钮和数字框均可调整从 0 开始的触发位置。示意图只表示触发条件。配置了 hdlHoverZh.gao.clocksMHz 的时钟会显示采样窗口时长。
3. 点击「保存配置」。如果附近有唯一工程和唯一启用的 RAO，优先建议工程引用路径。新建和另存不覆盖已有文件。要修改原配置请先打开已有 .rao，保存需确认。另存为不会修改工程清单或脚本。保存不会构建或下载。
4. 修改探针后重新构建并加载匹配位流。仍可通过命令「新建 GAO 探针（分步向导）」使用原来的向导。

可视化编辑器支持此插件生成的标准单核单窗口 M0 配置。为避免丢失高级参数，无法完整还原的文件请用官方工具或 XML 编辑器修改。信号树基于 RTL 源码扫描，不展开参数和层级实例。

## GAO 与 VaporView

单次采集后选择「用 VaporView 打开」，或右键已有的 .gwd。原始 capture_core0.csv 和 capture_core0.vcd 的右键入口会读取同名 .gwd。支持单窗口，最多 4 MiB、262144 点、512 路且总计不超过 200 万位。原文件保留，输出为带频率后缀的 VCD。采样时钟为重建的参考时钟，gao_trigger 标记触发点。按实际采样频率换算时间，避免使用原始导出文件的默认时间单位。

安装 lramseyer.vaporview 后，在工作区设置 hdlHoverZh.gao.autoVaporView 为 true 可自动打开。hdlHoverZh.gao.clocksMHz 可按时钟名设置频率，例如 {"sys_clk":50}。改频后请同步调整，未设置时会询问。普通仿真 VCD 无需转换。

## 在 Apio 或普通 Verilog 工程中使用

在 HDL 侧边栏点 **Apio / Verilog 配置**，也可以右键 apio.ini。此入口无需高云 IDE、许可证或 .gprj。若工作区根目录有 apio.ini，可选「添加到 Apio 工程」，写入 rtl/模块名/ 下的 .v 和 .hdlip.json，保留现有顶层与工程配置。其他工程选择「生成到目录」，按构建系统的要求将 .v 加入源文件列表。复制例化模板到顶层并接线，已有目录会拒绝覆盖。

RAM、FIFO 和 ROM 生成可读的同步 Verilog。FIFO 使用高有效同步复位，读写由当前空满状态决定。RAM 无初始化，双端口有写入时避免同地址并发。ROM 使用十六进制数据，空余地址补零。引脚名和时序请以当前模板和源码为准，与官方 IP 有区别。rPLL 直接例化 GW2A-18C 原语，输入固定 50 MHz，仿真需要相应原语模型。

高云模式生成到普通目录时，例化模板以 _tmp.txt 保存，避免被自动扫描为 HDL。官方 FIFO 的保护指令不受本机 Yosys 支持，请用 Apio 模式生成同步 FIFO。现有 .gwd 可以离线查看。Apio 构建本身不会注入官方 GAO 探针。

## 在 VS Code 内配置高云 IP

打开 HDL → 高云 IP 目录，点击核并核对器件。也可从工程 .gprj 的右键菜单进入「内嵌高云 IP 配置与导入」。选择位宽、深度或时钟输出后，端口和例化模板会同步更新。此流程在后台使用已安装的官方工具，无需启动高云 IDE 窗口。

- 存储器支持 SP、SDP、DP、ROM 和标准单时钟 FIFO，8、16、32 位，32 到 4096 字的 2 次幂深度。ROM 数据用空格分隔十六进制字，从地址 0 开始，后续补零。FIFO 使用 BSRAM，输出受保护的 .v 及仿真用 .vo。
- rPLL 针对 LogicPi 的 GW2A-18C，固定输入 50 MHz，可选输出 25、50、75、100、125、150 或 200 MHz。实际设计需核对输入频率和时序。其他器件和高级配置仍可使用官方完整目录。
- 「生成到目录」写入新的同名子目录。「生成并导入 .gprj」经确认后写入工程 src 下的模块目录，并保存工程清单。只添加 .v，不会修改顶层 RTL。用「复制模板」连接信号。目录已存在时请换名。重新打开 .hdlip.json 可以复用参数，原有 .ipc 仍走厂商窗口。
- 内嵌回放可读本地 GWD（最多 16 MiB，每窗口最多 512 条二进制信号），支持缩放、光标和触发点定位。横轴为采样点。在线采集后也可以选「内嵌回放」。高级触发设置仍在官方分析仪中完成。

## HDL 侧边栏

点击活动栏的芯片图标，或按 Ctrl+Shift+P 运行 **HDL: 打开 HDL 侧边栏**。工具箱按 IP 核、GAO 调试、工程与设置分组。点击齿轮进入本插件的原生设置页，可调整高云安装目录、窗口缩放、采集超时和补全提示。

Linux 下的工程文件视图会列出最多 300 个本地工程、IP 配置、探针、波形和约束文件，跳过 impl、node_modules 和 .git。点击条目进入对应工具。回看 .gwd 不要求释放串口。可通过 `hdlHoverZh.sidebar.showFiles` 隐藏文件区。资源管理器仍保留 RTL Tree。

## 安装

VS Code 1.85 或更新版本。打开命令面板（Ctrl+Shift+P），运行 **Extensions: Install from VSIX...**，选择 `hdl-hover-zh-0.13.0.vsix`。也可运行：

```sh
code --install-extension hdl-hover-zh-0.13.0.vsix
```

打开 `.v`、`.vh`、`.sv` 或 `.svh` 文件。将鼠标放到 `$clog2`、`always` 或 `localparam` 上。若悬停被关闭，在设置里打开 **Editor: Hover Enabled**。已有 Slang 提示可能和这份说明同时出现；看到标题 **HDL 中文** 就是本插件的内容。

## 高云官方工具（Linux）

按 Ctrl+Shift+P 搜索 **Gowin**，或用 RTL Tree 标题栏的芯片、波形按钮。插件从用户设置 `hdlHoverZh.gowin.installDir` 指定的安装目录读取文件，默认 `/opt/gowin-eda-ide`。已在 Linux 版 V1.9.12.04 上验证。调用厂商程序需要可信工作区和本机可用的高云环境。

### IP 参数与端口图

- **Gowin 官方 IP 核生成器** 启动 `gw_ide` 自带的 IP Core Generator。右键 `.gprj` 会尝试先打开工程，右键 `.ipc` 可直接进入官方 IP Customization 窗口。端口、参数和图示由高云提供。请在官方窗口核对参数、输出目录并确认生成。
- **新建 Gowin 官方 IP 配置** 可以从零开始。选择器件、IP、模块名和输出父目录。插件按本机 `.ipspec` 的器件和 Tcl 支持筛选，使用 `gw_sh` 创建临时工程，再将生成的 `.ipc` 保存到新建的模块目录，打开原生参数窗口。不会覆盖已有目录，也不会自动修改当前工程。
- 如果列表里没有所需模块（例如本版的 rPLL），直接使用 **Gowin 官方 IP 核生成器** 浏览完整的厂商目录。某些 IP 输出受保护的 HDL，使用前需确认与目标综合器的兼容性。
- 官方 IP 图形界面由 IDE 进程承载。Linux 通过系统 Python 3、PyGObject 和 AT-SPI 操作新启动进程中的指定控件，不发送全局按键。若桌面未启用辅助功能、出现许可证弹窗或控件名称变化，请在 IDE 中选 **Tools → IP Core Generator**，通过文件夹图标加载配置。缩放可通过用户设置 `hdlHoverZh.gowin.ideScale` 调整。

### GAO 在线逻辑分析仪

1. **可视化配置 Gowin GAO 探针** 支持从本机 `.v`、`.sv` 选取一个模块，选择时钟、探针、触发位、边沿、深度和位置。向导生成标准模式单采样核 `.rao`，单段静态触发表达式 M0。支持标量和数值范围总线，复杂声明或参数化位宽可手填 `data[7:0]` 等具体信号名。只新建配置，已有文件不会被覆盖。
2. 将 `.rao` 加入对应 Gowin 工程，重新综合、布局布线，再将带 GAO 的匹配设计下载到目标板。更改采样时钟或探针等硬件配置后需重新构建。已有匹配设计时可以跳过这两步。
3. 右键 `.rao` 或 `.gao` 选择 **打开 Gowin GAO 逻辑分析仪**，核对器件。该命令调用独立的 `gao_analyzer`。选择下载器后在 **Configuration** 双击 Match Unit 设置触发。F1 开始，F3 强制触发，F4 停止。点击 **core 0** 查看波形。右键 `.gwd` 可以回看已保存的波形。
4. 也可用 **Gowin GAO 单次采集并导出**。选择板卡器件、下载器和输出父目录后，插件调用 `gao_sh`，每次新建目录导出 GWD、VCD、CSV 和 JSON 报告。默认等待 30 秒，用户设置 `hdlHoverZh.gowin.captureTimeout` 可调整。支持取消，不会强制触发。输出面板 **HDL · Gowin** 会列出结果路径。

调试入口不传入位流，也不执行下载、烧录或擦除。需要手动下载时，请先确认硬件和当前板上程序。原生 GAO 自带的 Programmer 功能由用户单独控制。仅打开 `.rao` 不能给任意已在运行的程序添加探针。

**LogicPi G1** 使用 GW2A-18C、GW2A-LV18PG256C8/I7、FT2CH。在只有一个 FT2232（0403:6010）且 A 通道绑定 `ftdi_sio` 时，插件会询问是否临时释放串口。确认后由系统 Python 3、PyUSB 和 `fuser` 检查占用，临时分离 A 通道，退出分析仪或采集结束后恢复。不会卸载内核模块，也不会修改 B 通道。使用其他下载器可选「直接启动」。若下载器被占用，请先关闭其他 JTAG 程序和正在使用 A 通道的串口工具。

实测板上计数器每个时钟周期加一。高云原始 CSV、VCD 的时间列可能采用默认单位，请用采样点间距和实际采样时钟换算物理时间。参考本机 SUG114 第 4、5 章，SUG100 第 5.3 节及 SUG1220 第 4 章。

## 试试补全

- 在 HDL 文件里输入 `$cl` 后按 **Ctrl+Space**，可选 `$clog2`，列表里会显示中文说明。
- 输入 `alw` 可选 `always`、`always_comb`、`always_ff` 等。
- 输入 `sv_comb`、`sv_ff`、`sv_module` 或 `v_comb`，选补全项插入模板。SystemVerilog 专属模板请用在 `.sv` 里。
- 需要避免和 Slang 的建议重复时，把 `hdlHoverZh.completion.enabled` 设为 `false`，仍保留中文悬停。
- 补全只覆盖内置词条和模板；自定义模块、端口和变量由 Slang 等语言服务器处理。

## 输入时看快捷键

输入 `$cl` 或 `alw`，行尾会显示 **Ctrl+Space 补全**，右下角也有可点击的补全按钮。提示只出现在有匹配候选的代码行尾，不会写入文件。打开补全列表后，按 ↑↓ 选择、Esc 关闭；插入模板后，按 Tab 跳到下一个占位。

如果输入法占用了 Ctrl+Space，可直接点状态栏按钮。若你在 VS Code 的键盘快捷方式里改了 **Trigger Suggest** 的绑定，可用 `hdlHoverZh.shortcutHints.suggestKeyLabel` 更新显示文字。此设置只改标签，不会改键位。关闭 `hdlHoverZh.shortcutHints.enabled` 可隐藏这两处提示，不影响补全和悬停。

## RTL Tree：看模块层级

在 VS Code 打开整个工程文件夹，然后展开资源管理器里的 **RTL Tree**。以 UART 工程为例：

```text
uart_demo_top
└─ u_tx : uart_tx
```

点击 `u_tx` 跳到例化处，右键 **跳到模块定义** 跳到 `uart_tx.v`。侧栏上方可刷新或选择顶层，也可以把 testbench 选为根节点。默认读取 `apio.ini` 或 `fpga-project.toml` 的 `top-module`；没有配置时尝试从模块的引用关系推断。多文件夹工作区使用当前文件所在的工作区文件夹。常见构建输出目录不会参与索引。

这是源码层级树，不是 Yosys/Gowin 综合网表或电路图。它不会计算参数值、展开宏或判断条件生成分支，也不会逐项展开 generate 循环和实例数组。未索引的厂商 IP 会标为「未找到定义」。源码扫描上限为 500 个文件。

## 可视化配置 CST / SDC

打开一个已有的 `.cst` 或 `.sdc`（空文件也可以），右键选 **可视化配置 CST / SDC**，或者在命令面板运行 **HDL: 可视化配置 CST / SDC**。没有打开约束文件时，命令会让你选文件。

- **CST**：配置 `IO_LOC`（端口 → 封装引脚）和 `IO_PORT`（I/O 标准、上下拉、驱动强度）。修改已识别的行时，其他已有电气属性（例如 `BANK_VCCIO`）会保留。表格会提示识别到的重复 pin 或重复约束，不查询板卡引脚表或验证实际电压。
- **SDC**：配置绑定到单一顶层端口的 `create_clock`，周期用 ns，频率用 MHz；选一条时钟可查看两个周期的波形和占空比。两种模式都能拖动圆点、按方向键或输入时间来调整预览。**Apio / nextpnr** 不会保存预览边沿，也不会写入 `-waveform`；只有选 **Gowin EDA** 并勾选自定义边沿时，才会把边沿写入约束。把带自定义波形的约束切回 nextpnr 时，需明确取消自定义边沿才可应用。
- 可以添加和删除表格里的约束。预览确认后点 **应用到文件（未保存）**，再点 **打开源码** 并保存。本扩展不会主动保存或运行综合；若 VS Code 本身启用了 Auto Save，仍遵循编辑器的设置。
- 复杂约束（差分位置、多端口时钟、派生时钟、含高级选项或 Tcl 分支里的命令等）保留为源码，不出现在表格里。源码同时被修改时，需先重新加载才能应用。

参考：高云《设计时序约束用户指南》SUG940-2.0.5 §3.7（时钟编辑器）和 §5.2（create_clock）。本编辑器只修改约束，不改变板上的物理时钟频率。

## 生成 Verilog IP

点击资源管理器中 RTL Tree 右上角的 **+**，或按 Ctrl+Shift+P 选择 **HDL: 生成 Verilog IP**。通过 VS Code 原生列表和输入框选择模块、名称及参数。在只读预览右上角使用 **保存 IP 源码** 和 **复制 IP 例化模板**。也可右键本机目录或 HDL 文件指定默认保存位置。已有文件不会被覆盖。

独立生成器直接输出 Verilog-2001，无需 Gowin IDE、许可证、器件库或网络。位宽 1 至 64，存储深度为 16 至 16384 之间的 2 的幂。具体资源映射取决于综合器和目标器件。

- 单口、简单双口和真双口 RAM 均为同步读，无初始化。简单双口 A 写 B 读。双口使用独立时钟，任一端口写入时请避免另一端口同时访问同一地址。
- 单时钟 FIFO 按当前满空标志接受请求，满时忽略写入，空时忽略读取。首次有效读取前输出未定义。
- 无符号乘法器输出为输入位宽的两倍。循环计数器溢出后回到零。二者和 FIFO 均使用高有效同步复位。

## 可选功能 · 直接生成 Gowin Block RAM（Linux）

在可信工作区按 Ctrl+Shift+P，选择 **HDL: 生成 Gowin IP（Block RAM）**。也可右键目录、.v、.sv 或 .gprj。右键工程会把对应器件排在首位。请核对器件后缀和封装。

选择 SP、SDP 或 DP，输入模块名，选择位宽和深度。默认使用同步复位、Bypass 读模式，双端口等宽。预览只读 Verilog 后点击编辑器右上角「保存 IP 源码」，再按需复制例化模板。不会覆盖已有文件或修改工程清单。请自行将 .v 加入工程，确认资源用量和时序。

通过用户设置 `hdlHoverZh.gowin.installDir` 选择安装目录，默认 `/opt/gowin-eda-ide`。直接读取 device_package.csv 和 .ipspec，调用 bin/GowinModGen。已测试版本 V1.9.12.04。无需 .ipc 或 .gprj。其他 IP 仍可使用下方工作台。

## Gowin IP 工作台（Linux）

命令面板 → **HDL: Gowin IP 工作台**。也可以右键 .gprj 或 .ipc 打开。默认先查找安装目录的 bin，再查找 /usr/bin 和 PATH。可在用户设置指定本机工具路径。工作台启动 IDE 时使用 XWayland 和软件渲染，缩放默认为 2，可用 `hdlHoverZh.gowin.ideScale` 调整。

1. 可在 **新建 Gowin 官方 IP 配置** 创建 .ipc，也可以直接使用已有配置。工作台不发起许可申请，也不会自动把 Apio 工程转换为 Gowin 工程。
2. 在面板选择同一个器件/工程上下文中的 .gprj 与 .ipc，核对真正的 Module Name（优先读取 [General] 中的 module，缺失时使用文件名）。
3. **预览 · 读取参数**，运行后在 VS Code 的「HDL · Gowin」输出查看芯片工具报告的属性。
4. 若要覆盖参数，可填实际支持的 `属性=值`，再点 **预览 · 生成 IP**。只有确认后才运行 `gw_sh`。它调用官方的 `generate_target`，可能写入生成文件并将它们加入所选工程。面板不添加 `-force`，不发起整工程构建、下载或烧录。厂商工具可能为 IP 本身执行综合。

本机 V1.9.12.04 的 `read_ipc` 读取单时钟 FIFO（`fifo_sc`）时会异常退出。工作台对该类型提示使用官方图形窗口，并停用原 Tcl 操作。若已有同名生成文件，先用 Gowin IDE 确认输出位置，或在新测试工程里试用。本版不保证官方 IP 能由 Apio 或 Icarus 编译。依据：[Gowin Tcl 命令手册 SUG1220](https://www.gowinsemi.com/upload/database_doc/3262/document/68b8a001a6a92.pdf)。

## 用这段代码试试

```systemverilog
module hover_demo(input wire sys_clk);
  localparam integer DIV_W = $clog2(434);
  reg [DIV_W-1:0] cnt = 0;

  always @(posedge sys_clk) begin
    cnt <= cnt + 1'b1;
  end
endmodule
```

插件只给词条表里收录的关键字和系统函数提供中文提示，没有收录完整的语言标准，不负责项目符号补全、诊断、格式化或跳转。VHDL 不在本版范围内。

## 改词条或跑测试

词条在 `glossary.json`，每条可以包含 `description` 和 `example`。用 Node.js 18 或更新版本运行 `npm test`，无需安装 npm 依赖。修改后可用 `npx @vscode/vsce package --allow-missing-repository` 重新生成 VSIX。

可选集成测试使用 PATH 中的 Icarus Verilog、vvp、tclsh 及相邻的 logicpi-g1-uart-tx 示例。设置 `TEST_GOWIN_IPC=1` 可在临时目录测试已安装版本的多种官方配置生成。测试集不写硬件。
