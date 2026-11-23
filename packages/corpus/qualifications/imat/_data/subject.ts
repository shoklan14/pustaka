const subjects = [
  { label: "biology" },
  { label: "chemistry" },
  { label: "physics" },
  { label: "mathematics" },
  { label: "logic" },
  { label: "general-knowledge" },
] as const;

export function getSubjects() {
  return subjects.map((subject) => ({
    label: subject.label,
  }));
}
