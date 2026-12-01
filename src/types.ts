export type Role = 'player' | 'editor' | 'reviewer' | 'organiser' | 'admin'
export type Profile = { id: string; name: string; role: Role }
export type Source = { url: string; note: string }
export type Part = { label: string; points: number; answer?: string; aliases?: string[]; wrong?: string[] }
export type Question = { id: string; prompt: string; category: string; difficulty: string; parts: Part[]; reveal?: string; sources?: Source[] }
export type QuestionContent = Omit<Question, 'id' | 'parts' | 'reveal' | 'sources'> & {
  parts: Required<Part>[]; reveal: string; sources: Source[]; flags?: string[]
}
export type Pack = { id: string; title: string; theme: string }
export type Summary = Pack & { kind: string; opens_at: string; deadline: string; reveal_at: string; count: number; difficulties: string[] }
export type Mark = { version: string; part: number; given: string; points: number; max: number; review: boolean }
export type Answers = Record<string, string[]>
export type Round = {
  id: string; kind: string; title: string; theme: string; phase: string; questions: Question[];
  opensAt: string; deadline: string; revealAt: string; serverTime: string; revealed: boolean;
  receipt: string | null; submittedAt: string | null; answers: Answers; draftRevision: number;
  grade: Mark[] | null; score: number | null; bookmarks: string[]
}
export type Entry = { id: string; version: string; state: string; revision: number; duplicate: boolean; content: QuestionContent }
