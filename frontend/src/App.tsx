import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import Workspace from "./components/Workspace";
import WorkspaceOverlays from "./components/WorkspaceOverlays";
import { TooltipProvider } from "./components/ui/tooltip";
import Feed from "./pages/Feed";
import Sources from "./pages/Sources";
import Tasks from "./pages/Tasks";
import Settings from "./pages/Settings";
import Discover from "./pages/Discover";
import Projects from "./pages/Projects";
import "./discovery.css";
export default function App() {
  return (
    <HashRouter>
      <TooltipProvider delayDuration={250}>
        <WorkspaceOverlays>
          <Workspace>
            <Routes>
              <Route path="/" element={<Discover />} />
              <Route path="/projects" element={<Projects />} />
              <Route path="/feed" element={<Feed key="all" />} />
              <Route
                path="/favorites"
                element={<Feed key="favorites" favorite />}
              />
              <Route path="/sources" element={<Sources />} />
              <Route path="/tasks" element={<Tasks />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Workspace>
        </WorkspaceOverlays>
      </TooltipProvider>
    </HashRouter>
  );
}
