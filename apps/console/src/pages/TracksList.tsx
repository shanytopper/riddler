import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type EditorTrack } from "../api.ts";
import { hasWalk } from "../walk/storage.ts";

export function TracksList() {
  const navigate = useNavigate();
  const [tracks, setTracks] = useState<EditorTrack[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    void api
      .tracks()
      .then(setTracks)
      .catch(() => setError("Could not load tracks."));
  }, []);

  const create = async () => {
    setCreating(true);
    setError(null);
    try {
      const { trackId } = await api.createTrack(name.trim());
      navigate(`/tracks/${trackId}`);
    } catch (e) {
      setError(api.isApiError(e) ? e.message : "Could not create the track.");
      setCreating(false);
    }
  };

  return (
    <div className="wrap">
      <h1>Tracks</h1>
      <p className="muted">Edit a track's content and publish a new version.</p>

      <Link to="/walk" className="walk-entry">
        <svg
          viewBox="0 0 48 48"
          width="48"
          height="48"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.3"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M10 37h18c9 0 9-12 0-12H14C5 25 5 12 14 12h7" strokeDasharray="3 5" />
          <circle cx="9" cy="37" r="4" fill="currentColor" />
          <path d="M33 25s-9-9-9-15a9 9 0 0 1 18 0c0 6-9 15-9 15Z" />
          <circle cx="33" cy="10" r="3" />
        </svg>
        <span>
          <strong>{hasWalk() ? "Continue your walk" : "Walk a trail"}</strong>
          <span>Save places on your phone as you explore.</span>
        </span>
        <span aria-hidden="true">→</span>
      </Link>

      <div className="card">
        <label htmlFor="new-track">New track</label>
        <div className="actions" style={{ marginTop: 6 }}>
          <input
            id="new-track"
            type="text"
            value={name}
            placeholder="Track name"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !creating) void create();
            }}
            style={{ flex: 1 }}
          />
          <button className="primary" onClick={() => void create()} disabled={creating}>
            {creating ? "Creating…" : "Create track"}
          </button>
        </div>
        <p className="muted small" style={{ marginTop: 6 }}>
          Creates an empty, unpublished track with one station to build from.
        </p>
      </div>

      {error ? <div className="banner err">{error}</div> : null}
      {!tracks ? (
        <p className="muted">Loading…</p>
      ) : tracks.length === 0 ? (
        <p className="muted">No tracks yet.</p>
      ) : (
        <div style={{ marginTop: 12 }}>
          {tracks.map((track) => (
            <Link
              key={track.trackId}
              to={`/tracks/${track.trackId}`}
              className="card"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                textDecoration: "none",
                color: "inherit",
              }}
            >
              <strong style={{ flex: 1 }}>{track.name.en ?? track.name.he ?? track.slug}</strong>
              <span className="pill">
                {track.publishedVersion ? `published v${track.publishedVersion}` : "unpublished"}
              </span>
              {track.hasDraft ? <span className="pill warn">draft</span> : null}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
