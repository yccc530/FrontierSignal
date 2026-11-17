import {
  Activity,
  Bookmark,
  Code2,
  Radar,
  Radio,
  Rss,
  Settings2,
} from "lucide-react";
export const navigation = [
  { to: "/", label: "技术推荐", icon: Radar },
  { to: "/projects", label: "开源项目", icon: Code2 },
  { to: "/feed", label: "资讯库", icon: Rss },
  { to: "/favorites", label: "我的收藏", icon: Bookmark },
  { to: "/sources", label: "信息来源", icon: Radio },
  { to: "/tasks", label: "运行任务", icon: Activity },
  { to: "/settings", label: "系统设置", icon: Settings2 },
];
export const shortcutLabel = () =>
  /Mac/.test(navigator.platform) ? "Cmd" : "Ctrl";
