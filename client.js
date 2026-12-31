/*
 * 会话时间线 v0.1.6—— DSH 独立全页面插件
 * 位置：plugins/dsh-session-timeline-akmd/client.js
 *
 * 文件形态：DSH 客户端插件不是 ES module，而是通过 window.__ModuleLoader__.load 注册工厂函数。
 * 工厂里本插件只 require("react")，其余能力由宿主通过 props / ctx 注入；禁止 import 其它 DSH 客户端内部包。
 * 注册方式：apply(ctx) 里往插槽系统注册「侧边栏入口 + main 全局页面」，见文件末尾。
 *
 * 数据来源（由 slot 根上下文通过 props 注入的 selector hooks，store 变化时自动触发重渲染）：
 *   props.useSessions(selector)   -> SessionListState { ids, byId{id: SessionSummary} }
 *     SessionSummary: { id, title?, displayTitle, updatedAt, origin?, ... }
 *     updatedAt = max(会话创建时间, 最近一次用户 prompt/steer 时间)，Host 已算好，这里直接用。
 *   props.useWorkspaces(selector) -> WorkspaceSnapshot { items: WorkspaceView[], archivedSessionIds, ... }
 *     WorkspaceView: { workspaceId, path, title, sessionIds }
 *   props.openSession(sessionId)  -> 打开会话（apply 里包了一层 ctx.uiWorkspace.openSession）
 *
 * 数据流：
 *   全部会话（剔除 subagent）
 *     -> baseSessions：应用「工作区 + 名称搜索 + 状态页签（全部/未归档/已归档）」
 *     -> 年/月/日下拉选项从 baseSessions 动态生成（已选中的值始终保留）
 *     -> filtered：年份必选，月/日可选；按 updatedAt 倒序，同时刻用 id 稳定排序
 *     -> shown：从 200 条开始，每次「加载更多」+200，最多渲染 1600 条
 *     -> groups：按月分桶，月份组可折叠
 *   归档会话不剔除，通过状态页签筛选，并在「状态」列显示 已归档 / 未归档；
 *   行尾常驻「归档 / 还原」按钮（调 ctx.workspaces.archiveSession / unarchiveSession）。
 *
 * 时间口径：所有日期按浏览器本地时区；UI 显示的「最近用户发言」就是 updatedAt。
 * 「创建日期」需要 SessionWireHeader.createdAt，客户端 SessionSummary 没有该字段，故该字段按钮暂为禁用占位。
 * 创建日期的三条候选改法与影响评估（2026-12-29 记录，等 DSH 官方动作前不实现）见 README.md「创建日期（未实现）」一节。
 *
 * 样式：全部内联在本文件的 CSS 字符串里，类名前缀 __st_；颜色只用 DSH 主题 token（--dsw-alias-* 等），
 * 深浅主题能跟着宿主走。原生 <select> 的 option 需要显式深色样式，见下方 CSS。
 *
 * 修改/发布：改完用 npm pack 出 tgz，再通过 plugin_manager 的 install_bundle 装进 profile；
 * 本文件不依赖外部库，保持单文件可直接被 ModuleLoader 加载。
 */
window.__ModuleLoader__.load({
  id: "dsh-session-timeline-akmd",
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;
    var react = require("react");
    var h = react.createElement;
    var useState = react.useState;
    var useMemo = react.useMemo;

    // 面板标识：同时用作 sidebar.panellist 的 id 和 main 插槽的 key，两处必须一致。
    var PANEL_ID = "dsh-session-timeline-akmd";
    // 分页：默认/每次加载 200 条，DOM 最多渲染 1600 条，避免大量会话一次性撑爆页面。
    var PAGE_SIZE = 200;
    var MAX_VISIBLE = 1600;

    // 全部样式挂在组件内部的 <style> 上，类名前缀 __st_ 避免污染宿主。
    // 颜色一律走主题 token，原生 <select> 选项在暗色主题下需要显式指定背景/文字色。
    var CSS = `
.__st_page{color-scheme:dark;box-sizing:border-box;height:100%;overflow:auto;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);padding:calc(var(--dsh-frame-top-clearance,0px) + 20px) 28px 32px;}
.__st_inner{max-width:1040px;margin:0 auto;}
.__st_header{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;margin-bottom:16px;}
.__st_title{margin:0;font-size:22px;line-height:30px;font-weight:600;color:var(--dsw-alias-label-primary);}
.__st_sub{margin:4px 0 0;font-size:12px;line-height:17px;color:var(--dsw-alias-label-tertiary);}
.__st_filters{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:12px;border:0.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-sidebar-fill);margin-bottom:14px;}
.__st_tabs{display:flex;align-items:center;gap:8px;margin-bottom:10px;}
.__st_seg{display:inline-flex;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);overflow:hidden;}
.__st_seg_btn{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:17px;padding:5px 10px;cursor:pointer;font-family:inherit;}
.__st_seg_btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}
.__st_seg_btn[data-active="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);font-weight:600;}
.__st_seg_btn:disabled{opacity:0.45;cursor:not-allowed;}
.__st_select,.__st_search{font-family:inherit;font-size:12px;line-height:17px;height:28px;box-sizing:border-box;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-primary);padding:0 8px;outline:none;}
.__st_select:focus-visible,.__st_search:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-1px;}
.__st_select:disabled{opacity:0.45;}
.__st_select option{background-color:#161618;color:#f5f5f5;}
.__st_select option:checked{background-color:var(--dsw-alias-state-business-primary,#2f6bff);color:#ffffff;}
.__st_select option:disabled{color:#8a8a8a;}
.__st_search{width:200px;}
.__st_search::placeholder{color:var(--dsw-alias-label-tertiary);}
.__st_clear{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-tertiary);font-size:12px;cursor:pointer;padding:4px 6px;font-family:inherit;border-radius:var(--dsw-radius-sm);}
.__st_clear:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-interactive-bg-hover);}
.__st_groups{display:flex;flex-direction:column;gap:4px;}
.__st_group_head{display:flex;align-items:center;gap:6px;width:100%;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:17px;font-family:inherit;padding:6px 4px;cursor:pointer;text-align:left;border-radius:var(--dsw-radius-sm);}
.__st_group_head:hover{background:var(--dsw-alias-interactive-bg-hover);}
.__st_chev{display:inline-block;width:12px;text-align:center;font-size:9px;transition:transform 120ms ease;}
.__st_chev[data-open="true"]{transform:rotate(90deg);}
.__st_colhead,.__st_row{box-sizing:border-box;}
.__st_colhead{display:grid;grid-template-columns:minmax(0,1fr) 140px 168px 64px 84px;gap:12px;padding:2px 8px 6px 32px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:15px;border-bottom:0.5px solid var(--dsw-alias-border-l3);margin-bottom:2px;}
.__st_row{display:grid;grid-template-columns:minmax(0,1fr) 140px 168px 64px 84px;gap:12px;align-items:center;width:100%;border:0;background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;line-height:18px;padding:7px 8px 7px 32px;border-radius:var(--dsw-radius-sm);cursor:pointer;text-align:left;}
.__st_action{appearance:none;height:24px;padding:0 8px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:12px;line-height:15px;cursor:pointer;white-space:nowrap;}
.__st_action:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.__st_action:disabled{opacity:0.5;cursor:not-allowed;}
.__st_row:hover{background:var(--dsw-alias-interactive-bg-hover);}
.__st_row:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px;}
.__st_name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.__st_ws{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font-size:12px;}
.__st_date{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary);font-size:12px;white-space:nowrap;}
.__st_today{color:var(--dsw-alias-state-business-primary,#2f6bff);font-size:11px;font-weight:600;line-height:15px;white-space:nowrap;}
.__st_status{color:var(--dsw-alias-label-tertiary);font-size:12px;white-space:nowrap;}
.__st_status[data-archived="false"]{color:var(--dsw-alias-label-secondary);}
.__st_empty{padding:32px 12px;text-align:center;color:var(--dsw-alias-label-tertiary);font-size:13px;}
.__st_banner{margin:0 0 12px;padding:8px 10px;border-radius:var(--dsw-radius-md);font-size:12px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover);}
.__st_more_wrap{display:flex;justify-content:center;padding:14px 0 4px;}
.__st_more{appearance:none;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:12px;line-height:17px;padding:6px 14px;cursor:pointer;}
.__st_more:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.__st_cap_note{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:17px;}
`;

    // 数据还没就绪（store 刚初始化或注入的 hooks 缺失）时用的稳定空值，
    // 保持 selector 引用不变，避免订阅/useMemo 被反复触发。
    var EMPTY_IDS = [];
    var EMPTY_BY_ID = {};
    var EMPTY_ITEMS = [];
    var EMPTY_ARCHIVED = [];
    var EMPTY_SESSIONS = { ids: EMPTY_IDS, byId: EMPTY_BY_ID, phase: "ready" };
    var EMPTY_WORKSPACES = { items: EMPTY_ITEMS, archivedSessionIds: EMPTY_ARCHIVED, pinnedSessionIds: EMPTY_ITEMS, state: "idle", phase: "ready" };

    // 从会话库/工作区快照取需要的切片；写成独立 selector，只有对应切片引用变化时才触发重渲染。
    function selectIds(s) { return (s && s.ids) || EMPTY_IDS; }
    function selectById(s) { return (s && s.byId) || EMPTY_BY_ID; }
    function selectWorkspaceItems(s) { return (s && s.items) || EMPTY_ITEMS; }
    function selectArchived(s) { return (s && s.archivedSessionIds) || EMPTY_ARCHIVED; }
    // 正常运行时 props.useSessions/useWorkspaces 由插槽根上下文提供；拿不到时退回空快照，
    // 保证组件总能渲染（例如宿主还没注入数据源的环境）。
    function fallbackSessions(selector) { return selector(EMPTY_SESSIONS); }
    function fallbackWorkspaces(selector) { return selector(EMPTY_WORKSPACES); }

    function pad2(n) { return n < 10 ? "0" + n : String(n); }

    // 时间工具：全部用浏览器本地时区。partsOf 返回未补零的字符串，正好与 <select> 的 option value 一致；
    // 展示时再由 formatDate / groupLabel 补零或转换。应用内统一的「会话时间」= updatedAt（最近用户发言）。
    function partsOf(ts) {
      var d = new Date(ts);
      if (isNaN(d.getTime())) return null;
      return { y: String(d.getFullYear()), m: String(d.getMonth() + 1), d: String(d.getDate()) };
    }

    function formatDate(ts) {
      var p = partsOf(ts);
      if (!p) return "—";
      return p.y + "/" + pad2(Number(p.m)) + "/" + pad2(Number(p.d));
    }

    // 判断某条会话是否属于「今天」：用本地日期与 partsOf 的未补零字符串比较。
    function isToday(ts) {
      var p = partsOf(ts);
      if (!p) return false;
      var now = new Date();
      return p.y === String(now.getFullYear()) && p.m === String(now.getMonth() + 1) && p.d === String(now.getDate());
    }

    // 按月分组用的 key（YYYY-MM）与标题（去掉年份，只显示「12月」）。
    function groupKey(ts) {
      var p = partsOf(ts);
      return p ? p.y + "-" + pad2(Number(p.m)) : "unknown";
    }

    function groupLabel(key) {
      if (key === "unknown") return "未知日期";
      var bits = key.split("-");
      return Number(bits[1]) + "月";
    }

    // 默认筛选视图 = 当前本地年 + 当前月；「清空筛选」也回到这里。
    function currentYearMonth() {
      var d = new Date();
      return { y: String(d.getFullYear()), m: String(d.getMonth() + 1) };
    }

    // 年份/月份/日期选项都按数值倒序（最新在前）。
    function sortDesc(values) {
      return values.sort(function (a, b) { return Number(b) - Number(a); });
    }

    function SessionTimelinePanel(props) {
      // 通过 slot 注入的 selector hooks 订阅会话列表与工作区快照；
      // store 变化时自动触发本组件重渲染，无需轮询。
      var useSessions = props.useSessions || fallbackSessions;
      var useWorkspaces = props.useWorkspaces || fallbackWorkspaces;
      var openSession = props.openSession;
      var archiveSession = props.archiveSession;
      var unarchiveSession = props.unarchiveSession;

      var ids = useSessions(selectIds);
      var byId = useSessions(selectById);
      var widgetItems = useWorkspaces(selectWorkspaceItems);
      var archivedIds = useWorkspaces(selectArchived);

      // 筛选状态：
      // year/month 初始化为当前年月；month/day 为空字符串表示「全部月份 / 全部日期」。
      // year 始终有值（一次只看一年）；workspaceId 空 = 全部工作区，"__ungrouped__" = 未分组；
      // query 为名称搜索；statusTab 是归档状态页签（all / unarchived / archived）；
      // visibleCount 控制分页（200/400/…/1600）；collapsed 记录收起的月份组；
      // openError 保存打开会话失败时的报错，actionError 保存归档/还原失败提示，用于界面展示。
      var initialParts = currentYearMonth();
      var yearState = useState(initialParts.y);
      var year = yearState[0];
      var setYear = yearState[1];
      var monthState = useState(initialParts.m);
      var month = monthState[0];
      var setMonth = monthState[1];
      var dayState = useState("");
      var day = dayState[0];
      var setDay = dayState[1];
      var workspaceState = useState("");
      var workspaceId = workspaceState[0];
      var setWorkspaceId = workspaceState[1];
      var queryState = useState("");
      var query = queryState[0];
      var setQuery = queryState[1];
      var statusState = useState("all");
      var statusTab = statusState[0];
      var setStatusTab = statusState[1];
      var visibleState = useState(PAGE_SIZE);
      var visibleCount = visibleState[0];
      var setVisibleCount = visibleState[1];
      var collapsedState = useState({});
      var collapsed = collapsedState[0];
      var setCollapsed = collapsedState[1];
      var errorState = useState("");
      var openError = errorState[0];
      var setOpenError = errorState[1];
      var actionErrorState = useState("");
      var actionError = actionErrorState[0];
      var setActionError = actionErrorState[1];
      var pendingState = useState({});
      var pending = pendingState[0];
      var setPending = pendingState[1];

      // 归档会话 id 集合：归档会话仍会显示在列表里，只在「状态」列标记已归档 / 未归档。
      var archivedSet = useMemo(function () {
        return new Set(archivedIds || []);
      }, [archivedIds]);

      // sessionId -> workspaceId 映射：用于工作区筛选和「未分组」判断；
      // 同一会话只归第一个包含它的工作区（与原生侧栏一致）。
      var workspaceOf = useMemo(function () {
        var map = new Map();
        (widgetItems || []).forEach(function (w) {
          (w.sessionIds || []).forEach(function (sid) {
            if (!map.has(sid)) map.set(sid, w.workspaceId);
          });
        });
        return map;
      }, [widgetItems]);

      // sessionId -> 工作区显示名：列表「所属工作区」列用；取 title/path/workspaceId，
      // 不属于任何工作区的会话显示「未分组」。
      var workspaceLabelOf = useMemo(function () {
        var map = new Map();
        (widgetItems || []).forEach(function (w) {
          var label = w.title || w.path || w.workspaceId;
          (w.sessionIds || []).forEach(function (sid) {
            if (!map.has(sid)) map.set(sid, label);
          });
        });
        return map;
      }, [widgetItems]);

      // 组装全部会话：按 ids 顺序取 byId，并剔除 subagent 会话（与原生侧栏一致）。
      // 这里故意不剔除归档会话，归档状态交给 archivedSet 在「状态」列展示。
      var allSessions = [];
      (ids || []).forEach(function (sid) {
        var s = byId && byId[sid];
        if (!s || s.origin === "subagent") return;
        allSessions.push(s);
      });

      // baseSessions = 应用「工作区 + 名称搜索 + 状态页签」后的集合。
      // 年份/月份/日期下拉和最终结果都从它派生，所以下拉永远只列出当前条件下真实存在的日期；
      // 已选中的年/月/日即使对应 0 条会话也保留在选项里（见下面各 options 的补选逻辑）。
      var q = query.trim().toLowerCase();
      var baseSessions = allSessions.filter(function (s) {
        if (statusTab === "archived" && !archivedSet.has(s.id)) return false;
        if (statusTab === "unarchived" && archivedSet.has(s.id)) return false;
        if (workspaceId === "__ungrouped__") {
          if (workspaceOf.has(s.id)) return false;
        } else if (workspaceId && workspaceOf.get(s.id) !== workspaceId) {
          return false;
        }
        if (q) {
          var title = (s.displayTitle || s.title || "").toLowerCase();
          if (title.indexOf(q) === -1) return false;
        }
        return true;
      });

      // 年份选项：baseSessions 里出现过的年份 + 当前选中值；倒序排列。
      // 年份必选，不提供「全部年份」——一次只看一年，避免跨年列表过长。
      var yearSet = {};
      var years = [];
      baseSessions.forEach(function (s) {
        var p = partsOf(s.updatedAt);
        if (!p) return;
        if (!yearSet[p.y]) { yearSet[p.y] = true; years.push(p.y); }
      });
      if (years.indexOf(year) === -1) years.push(year);
      sortDesc(years);

      // 月份选项：只列当前年份下出现过的月份 + 当前选中值；value "" = 全部月份。
      var monthSet = {};
      var months = [];
      baseSessions.forEach(function (s) {
        var p = partsOf(s.updatedAt);
        if (p && p.y === year && !monthSet[p.m]) { monthSet[p.m] = true; months.push(p.m); }
      });
      if (month && months.indexOf(month) === -1) months.push(month);
      sortDesc(months);

      // 日期选项：只有选了月份才生成；value "" = 全部日期。
      var daySet = {};
      var days = [];
      if (month) {
        baseSessions.forEach(function (s) {
          var p = partsOf(s.updatedAt);
          if (p && p.y === year && p.m === month && !daySet[p.d]) { daySet[p.d] = true; days.push(p.d); }
        });
        if (day && days.indexOf(day) === -1) days.push(day);
        sortDesc(days);
      }

      // 可见结果：必须匹配所选年份；月、日只在选了时才参与过滤；
      // 按最近用户发言（updatedAt）倒序，同时刻用会话 id 保证顺序稳定。
      var filtered = baseSessions.filter(function (s) {
        var p = partsOf(s.updatedAt);
        if (!p) return false;
        if (p.y !== year) return false;
        if (month && p.m !== month) return false;
        if (day && p.d !== day) return false;
        return true;
      }).sort(function (a, b) {
        var diff = (b.updatedAt || 0) - (a.updatedAt || 0);
        return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id));
      });

      // 分页切片：最多渲染 MAX_VISIBLE 条；还有更多时 nextCount 给出下一批数量。
      var shown = filtered.slice(0, Math.min(visibleCount, MAX_VISIBLE));
      var hasMore = shown.length < filtered.length && shown.length < MAX_VISIBLE;
      var capped = filtered.length > shown.length && shown.length >= MAX_VISIBLE;
      var nextCount = Math.min(PAGE_SIZE, MAX_VISIBLE - shown.length, filtered.length - shown.length);

      // 把当前已加载的行按月分桶；数据已按时间倒序，所以桶也按新→旧排列。
      var groups = [];
      var groupSeen = {};
      shown.forEach(function (s) {
        var key = groupKey(s.updatedAt);
        var g = groupSeen[key];
        if (!g) {
          g = { key: key, label: groupLabel(key), sessions: [] };
          groupSeen[key] = g;
          groups.push(g);
        }
        g.sessions.push(s);
      });

      // 折叠/展开月份组：收起的 key 存在本地 state；切换筛选不会丢，刷新页面重置。
      function toggleGroup(key) {
        setCollapsed(function (prev) {
          var next = Object.assign({}, prev);
          if (next[key]) delete next[key];
          else next[key] = true;
          return next;
        });
      }

      // 点击会话：调 apply 注入的 openSession（→ ctx.uiWorkspace.openSession）；
      // 用 try/catch 兜住失败并在页面上显示错误条。
      function handleOpen(session) {
        try {
          setOpenError("");
          openSession(session.id);
        } catch (err) {
          setOpenError(String(err && err.message ? err.message : err));
        }
      }

      // 归档 / 还原：不弹确认；运行中的会话由 Host 拒绝（workspace/session-active），
      // 这里只提示「此为运行中会话」。pending 以 sessionId 为键，按钮在请求期间禁用。
      function handleArchiveToggle(session, archived) {
        if (!session || pending[session.id]) return;
        setActionError("");
        setOpenError("");
        setPending(function (prev) {
          var next = Object.assign({}, prev);
          next[session.id] = true;
          return next;
        });
        var operation;
        try {
          if (archived) {
            if (typeof unarchiveSession !== "function") throw new Error("未提供还原服务");
            operation = unarchiveSession(session.id);
          } else {
            if (typeof archiveSession !== "function") throw new Error("未提供归档服务");
            operation = archiveSession(session.id);
          }
        } catch (err) {
          operation = Promise.reject(err);
        }
        Promise.resolve(operation).catch(function (err) {
          var code = err && err.rpcError && err.rpcError.code;
          if (!archived && (code === "workspace/session-active" || (err && err.message && String(err.message).indexOf("workspace/session-active") !== -1))) {
            setActionError("此为运行中会话");
          } else {
            setActionError((archived ? "还原" : "归档") + "失败：" + (err && err.message ? err.message : String(err)));
          }
        }).then(function () {
          setPending(function (prev) {
            var next = Object.assign({}, prev);
            delete next[session.id];
            return next;
          });
        });
      }

      // 清空筛选：回到默认视图（当前年 + 当月 + 页签「全部」）并重置分页；不是「显示全部时间」。
      function resetFilters() {
        var cur = currentYearMonth();
        setYear(cur.y);
        setMonth(cur.m);
        setDay("");
        setWorkspaceId("");
        setQuery("");
        setStatusTab("all");
        setActionError("");
        setOpenError("");
        setVisibleCount(PAGE_SIZE);
      }

      // 加载更多：每次多显示 PAGE_SIZE 条，但不超过 MAX_VISIBLE。
      function loadMore() {
        setVisibleCount(function (count) {
          return Math.min(MAX_VISIBLE, count + PAGE_SIZE);
        });
      }

      // 页面结构：标题 + 统计行 + 筛选栏 + 错误条 + 按月分组列表 + 加载更多 / 上限提示。
      // 页面自带 <style>，随组件挂载/卸载。
      return h("div", { className: "__st_page" },
        h("style", null, CSS),
        h("div", { className: "__st_inner" },
          h("header", { className: "__st_header" },
            h("div", null,
              h("h1", { className: "__st_title" }, "会话时间线 v0.1.6"),
              h("p", { className: "__st_sub" },
                allSessions.length === 0
                  ? "暂无会话"
                  : "共 " + filtered.length + " / " + allSessions.length + " 个会话"
                    + (shown.length < filtered.length ? " · 已显示 " + shown.length + " 条" : "")
                    + " · 按最近用户发言倒序、按月分组")
            )
          ),
          // 状态页签：只筛归档状态；与下方筛选栏共用一套条件，切页签不清空时间/工作区/搜索。
          h("div", { className: "__st_tabs" },
            h("div", { className: "__st_seg", role: "tablist", "aria-label": "归档状态" },
              [["all", "全部"], ["unarchived", "未归档"], ["archived", "已归档"]].map(function (tab) {
                var active = statusTab === tab[0];
                return h("button", {
                  key: tab[0], type: "button", role: "tab", className: "__st_seg_btn",
                  "aria-selected": active, "data-active": String(active),
                  onClick: function () {
                    setStatusTab(tab[0]);
                    setVisibleCount(PAGE_SIZE);
                    setActionError("");
                  }
                }, tab[1]);
              })
            )
          ),
          h("div", { className: "__st_filters" },
            // 时间字段切换：目前只有「最近用户发言」可用；「创建日期」待接入（保留占位）。
            // 候选改法与影响评估记在 README.md「创建日期（未实现）」一节，未获实现指令前不要解锁此按钮。
            h("div", { className: "__st_seg", role: "group", "aria-label": "时间字段" },
              h("button", { type: "button", className: "__st_seg_btn", "data-active": "true" }, "最近用户发言"),
              h("button", { type: "button", className: "__st_seg_btn", disabled: true, title: "创建日期需要会话头数据，本版本暂未接入" }, "创建日期（待接入）")
            ),
            // 年份必选：切换年份时清空月/日并重置分页。
            h("select", {
              className: "__st_select", "aria-label": "年份", value: year,
              onChange: function (e) { setYear(e.target.value); setMonth(""); setDay(""); setVisibleCount(PAGE_SIZE); }
            },
              years.map(function (y) { return h("option", { key: y, value: y }, y + "年"); })
            ),
            // 月份可选：切换月份时清空日并重置分页。
            h("select", {
              className: "__st_select", "aria-label": "月份", value: month, disabled: !year,
              onChange: function (e) { setMonth(e.target.value); setDay(""); setVisibleCount(PAGE_SIZE); }
            },
              h("option", { value: "" }, "全部月份"),
              months.map(function (m) { return h("option", { key: m, value: m }, Number(m) + "月"); })
            ),
            // 日期只有选了月份才可用；切换日期重置分页。
            h("select", {
              className: "__st_select", "aria-label": "日期", value: day, disabled: !month,
              onChange: function (e) { setDay(e.target.value); setVisibleCount(PAGE_SIZE); }
            },
              h("option", { value: "" }, "全部日期"),
              days.map(function (d) { return h("option", { key: d, value: d }, Number(d) + "日"); })
            ),
            // 工作区：全部 / 各工作区 / 未分组（不属于任何工作区的会话）。
            h("select", {
              className: "__st_select", "aria-label": "工作区", value: workspaceId,
              onChange: function (e) { setWorkspaceId(e.target.value); setVisibleCount(PAGE_SIZE); }
            },
              h("option", { value: "" }, "全部工作区"),
              (widgetItems || []).map(function (w) {
                return h("option", { key: w.workspaceId, value: w.workspaceId }, w.title || w.path || w.workspaceId);
              }),
              h("option", { value: "__ungrouped__" }, "未分组")
            ),
            // 名称搜索：对 displayTitle/title 做大小写不敏感的子串匹配，输入时重置分页。
            h("input", {
              className: "__st_search", type: "search", value: query, placeholder: "按会话名称搜索…",
              "aria-label": "按会话名称搜索",
              onChange: function (e) { setQuery(e.target.value); setVisibleCount(PAGE_SIZE); }
            }),
            h("button", { type: "button", className: "__st_clear", onClick: resetFilters }, "清空筛选")
          ),
          actionError ? h("p", { className: "__st_banner", role: "alert" }, actionError) : null,
          openError ? h("p", { className: "__st_banner", role: "alert" }, "打开会话失败：" + openError) : null,
          groups.length === 0
            ? h("div", { className: "__st_empty" }, allSessions.length === 0 ? "还没有可显示的会话。" : "没有符合筛选条件的会话。可切换年份/月份，或点「清空筛选」回到当前月。")
            : h("div", { className: "__st_groups" },
                groups.map(function (g) {
                  var isOpen = !collapsed[g.key];
                  return h("section", { key: g.key, className: "__st_group" },
                    // 月份组标题：点击折叠/展开；折叠时 React 不渲染子行，省 DOM。
                    h("button", {
                      type: "button", className: "__st_group_head", "aria-expanded": isOpen,
                      onClick: function () { toggleGroup(g.key); }
                    },
                      h("span", { className: "__st_chev", "data-open": String(isOpen) }, "▶"),
                      h("span", null, g.label + " · " + g.sessions.length + " 个会话")
                    ),
                    isOpen ? h("div", null,
                      h("div", { className: "__st_colhead" },
                        h("span", null, "名称"),
                        h("span", null, "所属工作区"),
                        h("span", null, "最近用户发言"),
                        h("span", null, "状态"),
                        h("span", null, "操作")
                      ),
                      g.sessions.map(function (s) {
                        var title = s.displayTitle || s.title || "";
                        var archived = archivedSet.has(s.id);
                        var busy = !!pending[s.id];
                        return h("div", {
                          key: s.id, className: "__st_row", role: "button", tabIndex: 0,
                          title: title,
                          onClick: function () { handleOpen(s); },
                          onKeyDown: function (e) {
                            // 只有行本身获得焦点时才响应；行内操作按钮的键盘事件由它自己处理。
                            if (e.target !== e.currentTarget) return;
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleOpen(s);
                            }
                          }
                        },
                          h("span", { className: "__st_name" }, title || "（无标题会话）"),
                          // 所属工作区：显示名过长时由 CSS 省略号截断，悬停 title 看全名。
                          h("span", {
                            className: "__st_ws",
                            title: workspaceLabelOf.get(s.id) || "未分组"
                          }, workspaceLabelOf.get(s.id) || "未分组"),
                          // 时间列：最近用户发言日期；如果是今天，追加「◀ 今天」指针标记。
                          h("span", { className: "__st_date" },
                            formatDate(s.updatedAt),
                            isToday(s.updatedAt)
                              ? h("span", { className: "__st_today", title: "该会话的最近用户发言在今天" }, "◀ 今天")
                              : null
                          ),
                          h("span", {
                            className: "__st_status",
                            "data-archived": String(archived)
                          }, archived ? "已归档" : "未归档"),
                          // 行尾常驻操作按钮：归档 / 还原。stopPropagation 防止触发整行打开会话。
                          h("button", {
                            type: "button", className: "__st_action",
                            disabled: busy,
                            title: archived ? "还原会话" : "归档会话",
                            onClick: function (e) {
                              e.stopPropagation();
                              handleArchiveToggle(s, archived);
                            },
                            onKeyDown: function (e) { e.stopPropagation(); }
                          }, busy ? "处理中…" : (archived ? "还原" : "归档"))
                        );
                      })
                    ) : null
                  );
                }),
                hasMore
                  ? h("div", { className: "__st_more_wrap" },
                      h("button", { type: "button", className: "__st_more", onClick: loadMore },
                        "加载更多（再显示 " + nextCount + " 条）")
                    )
                  : null,
                capped
                  ? h("div", { className: "__st_more_wrap" },
                      h("span", { className: "__st_cap_note" }, "已显示最近 " + MAX_VISIBLE + " 条，请用年份/月份或搜索缩小范围。")
                    )
                  : null
              )
        )
      );
    }

    // 侧边栏入口图标（内联 SVG，currentColor 自动跟随主题文字色）。
    function PanelIcon(props) {
      var size = props && props.size ? props.size : 18;
      return h("svg", {
        width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
        strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true"
      },
        h("rect", { x: 3, y: 5, width: 18, height: 16, rx: 2 }),
        h("path", { d: "M3 9h18" }),
        h("path", { d: "M8 3v4M16 3v4" }),
        h("path", { d: "M8 13h4M8 17h6" })
      );
    }

    // 插件入口：
    // 1) 注册 main keyed slot（全局页面），key = PANEL_ID；给面板组件注入 openSession；
    // 2) 注册 sidebar.panellist 列表项（同一个 id，点击后 layout 会选中对应的 main key）。
    // inject 声明需要的服务：插槽系统、工作区跳转、工作区归档/还原。只占这两个插槽，不改宿主自带的工作区面板。
    function apply(ctx) {
      ctx.slots.inject("main", function () {
        ctx.slots.register({ name: "main", key: PANEL_ID }, function (props) {
          return h(SessionTimelinePanel, Object.assign({}, props, {
            openSession: function (sessionId) { ctx.uiWorkspace.openSession(sessionId); },
            archiveSession: function (sessionId) { return ctx.workspaces.archiveSession(sessionId); },
            unarchiveSession: function (sessionId) { return ctx.workspaces.unarchiveSession(sessionId); }
          }));
        });
        return ctx.slots.inject("sidebar.panellist", function () {
          return ctx.slots.register({
            name: "sidebar.panellist", id: PANEL_ID, order: 35, label: "会话时间线 v0.1.6"
          }, PanelIcon);
        });
      });
    }

    var inject = ["slots", "uiWorkspace", "workspaces"];
    exports.apply = apply;
    exports.inject = inject;
    return module.exports;
  }
});
