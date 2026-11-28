export default function SceneLoading({ progress }: { progress?: number }) {
  const percent = progress === undefined ? undefined : Math.floor(Math.max(0, Math.min(100, progress)));
  return <div className="scene-loading" aria-busy="true">
    <p role="status">Loading the shelf…</p>
    <div className="scene-loading-track" role="progressbar" aria-label="Loading the shelf"
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <span className={`scene-loading-fill${percent === undefined ? ' indeterminate' : ''}`}
        style={percent === undefined ? undefined : { transform: `scaleX(${percent / 100})` }} />
    </div>
    {percent !== undefined && <span className="scene-loading-value" aria-hidden="true">{percent}%</span>}
  </div>;
}
