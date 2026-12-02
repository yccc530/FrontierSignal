import {
  Box,
  Code2,
  Database,
  FileText,
  LayoutList,
  Workflow,
  Wrench,
} from "lucide-react";
import { createContext } from "react";
import type { SectionTab } from "../components/SectionTabs";

export const readingCategories: SectionTab[] = [
  { id: "", label: "全部", icon: LayoutList },
  { id: "models", label: "模型", icon: Box },
  { id: "papers", label: "论文", icon: FileText },
  { id: "projects", label: "项目", icon: Code2 },
  { id: "tools", label: "工具", icon: Wrench },
  { id: "datasets", label: "数据集", icon: Database },
  { id: "workflows", label: "工作流", icon: Workflow },
];

// The same tablist stays available inline when the navigation rail is collapsed.
export const CategorySlot = createContext<HTMLElement | null>(null);
