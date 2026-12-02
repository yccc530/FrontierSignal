import {
  HashRouter,
  Navigate,
  Route,
  Routes,
  useSearchParams,
} from "react-router-dom";
import { lazy, Suspense } from "react";
import Workspace from "./components/Workspace";
import WorkspaceOverlays from "./components/WorkspaceOverlays";
import { TooltipProvider } from "./components/ui/tooltip";
import Feed from "./pages/Feed";
import Sources from "./pages/Sources";
import Tasks from "./pages/Tasks";
import Settings from "./pages/Settings";
import HomeCatalog from "./pages/HomeCatalog";
const Discover = lazy(() => import("./pages/Discover"));
import Projects from "./pages/Projects";
import "./discovery.css";
import "./research.css";
const Collection = lazy(() => import("./pages/ResearchCollection"));
const Compare = lazy(() => import("./pages/ResearchCompare"));
const Report = lazy(() => import("./pages/ResearchReports"));
const Inbox = lazy(() => import("./pages/ResearchInbox"));
function DiscoverPage() {
  const [params] = useSearchParams();
  if (params.get("panel") === "inbox") return <Inbox />;
  if (params.get("view") === "curated" || params.has("tab"))
    return <Discover />;
  return <HomeCatalog />;
}
const Archive = lazy(() =>
  import("./pages/ResearchReports").then((m) => ({ default: m.ReportArchive })),
);
export default function App() {
  return (
    <HashRouter>
      <TooltipProvider delayDuration={250}>
        <WorkspaceOverlays>
          <Workspace>
            <Suspense fallback={<p role="status">正在读取研究工作区…</p>}>
              <Routes>
                <Route path="/" element={<DiscoverPage />} />
                <Route path="/projects" element={<Projects />} />
                <Route path="/feed" element={<Feed key="all" />} />
                <Route
                  path="/favorites"
                  element={<Feed key="favorites" favorite />}
                />
                <Route path="/sources" element={<Sources />} />
                <Route
                  path="/favorites/collections/:id"
                  element={<Collection />}
                />
                <Route path="/favorites/reports" element={<Archive />} />
                <Route path="/favorites/reports/:id" element={<Report />} />
                {[
                  "/feed",
                  "/projects",
                  "/favorites",
                  "/favorites/collections/:id",
                ].map((path) => (
                  <Route
                    key={path}
                    path={`${path}/compare`}
                    element={<Compare />}
                  />
                ))}
                <Route path="/tasks" element={<Tasks />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </Workspace>
        </WorkspaceOverlays>
      </TooltipProvider>
    </HashRouter>
  );
}
