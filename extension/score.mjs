// Cosine similarity in hundredths. Require corroboration by several prompts.
// Specific framing can be relevant even when the outfit-review prompt also matches.
export function scoreImage(vector, prompts) {
  const norm = Math.hypot(...vector);
  if (vector.length !== 512 || !Number.isFinite(norm) || norm === 0) throw new Error('Invalid embedding');
  function similarity(group) {
    const values = group.map(row => {
      let dot = 0;
      for (let i = 0; i < vector.length; i++) dot += vector[i] * row[i];
      return 100 * dot / norm;
    }).sort((a, b) => b - a);
    return 0.55 * values[0] + 0.30 * values[1] + 0.15 * values[2];
  }
  const neutral = similarity(prompts.ordinary);
  const pose = similarity(prompts.suggestive);
  const framing = similarity(prompts.framing);
  const evidence = Math.max(pose - 0.70 * neutral - 5.55, framing - 0.45 * neutral - 11.05);
  // If all three groups have unusually high similarities, a clear lead for
  // neutral descriptions must still be able to outweigh the absolute score.
  return Math.min(evidence, Math.max(pose, framing) - neutral + 2.5);
}
