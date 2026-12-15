import { useEffect, useState } from "react";
import { Link, Route, Routes } from "react-router-dom";
import { api } from "./api.ts";
import { useTrailBackups } from "./backup/useTrailBackups.ts";
import { Backups } from "./pages/Backups.tsx";
import { Login } from "./pages/Login.tsx";
import { TrackEditor, leaveWarning } from "./pages/TrackEditor.tsx";
import { TracksList } from "./pages/TracksList.tsx";
import { Walk } from "./pages/Walk.tsx";

export function App() {
  const [authed, setAuthed] = useState<boolean | null>(null);

  useEffect(() => {
    void api
      .session()
      .then((r) => setAuthed(r.authed))
      .catch(() => setAuthed(false));
  }, []);

  if (authed === null) return <div className="wrap muted">Loading…</div>;
  if (!authed) return <Login onLogin={() => setAuthed(true)} />;
  return <SignedIn onLogout={() => setAuthed(false)} />;
}

function SignedIn({ onLogout }: { onLogout: () => void }) {
  const backup = useTrailBackups();
  const [unsaved, setUnsaved] = useState(false);

  return (
    <>
      <div className="topbar">
        <Link to="/" className="brand" style={{ textDecoration: "none", color: "inherit" }}>
          Riddles Console
        </Link>
        <div className="spacer" />
        <button
          className="ghost"
          onClick={async () => {
            if (unsaved && !window.confirm(leaveWarning)) return;
            await api.logout();
            onLogout();
          }}
        >
          Sign out
        </button>
      </div>
      <Routes>
        <Route path="/" element={<TracksList backup={backup} />} />
        <Route path="/backups" element={<Backups backup={backup} />} />
        <Route path="/walk" element={<Walk />} />
        <Route path="/tracks/:id" element={<TrackEditor onDirtyChange={setUnsaved} />} />
        <Route path="*" element={<TracksList backup={backup} />} />
      </Routes>
    </>
  );
}
