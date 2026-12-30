// Studies I–K grade the files even when a session stops early. The stage
// describes that artifact, while the mark scores the whole episode.
export function episodeMark(error, artifactMark) {
  if (!error) return artifactMark;
  return /abort|timeout/i.test(error) ? 'C' : 'I';
}
