import { randomUUID } from 'node:crypto';
import { defaultSettings, type Board, type Layer, type Repo, type Session } from '../shared/types.ts';

export class BoardError extends Error {}

type Added = { board: Board; id: string };
const MAX_DEPTH = 3;

export const emptyBoard = (): Board => ({ version: 1, repos: [], sessions: {}, settings: structuredClone(defaultSettings) });

const newId = () => randomUUID().slice(0, 8);

function cleanName(name: string): string {
  const n = name.trim();
  if (!n) throw new BoardError('名前を入力してください');
  return n;
}

/** container は repo か層。depth は repo が0、層が1〜3 */
interface Found { container: Layer; parent: Layer | null; depth: number; repo: Repo }

function* walk(b: Board): Generator<Found> {
  function* visit(container: Layer, parent: Layer | null, depth: number, repo: Repo): Generator<Found> {
    yield { container, parent, depth, repo };
    for (const l of container.layers) yield* visit(l, container, depth + 1, repo);
  }
  for (const r of b.repos) yield* visit(r, null, 0, r);
}

function find(b: Board, id: string): Found {
  for (const f of walk(b)) if (f.container.id === id) return f;
  throw new BoardError('対象が見つかりません');
}

const height = (l: Layer): number => 1 + Math.max(0, ...l.layers.map(height));
const contains = (l: Layer, id: string): boolean => l.id === id || l.layers.some(c => contains(c, id));

export function findContainer(b: Board, sessionId: string): { repoId: string; containerId: string } {
  for (const f of walk(b)) if (f.container.sessionIds.includes(sessionId)) return { repoId: f.repo.id, containerId: f.container.id };
  throw new BoardError('対象が見つかりません');
}

export function addRepo(b: Board, init: { path: string; name: string }): Added {
  const same = b.repos.find(r => r.path === init.path);
  if (same) return { board: b, id: same.id };
  const repo: Repo = { id: newId(), name: init.name, path: init.path, collapsed: false, layers: [], sessionIds: [] };
  return { board: { ...b, repos: [...b.repos, repo] }, id: repo.id };
}

export function addLayer(b: Board, parentId: string, name: string): Added {
  const board = structuredClone(b), { container, depth } = find(board, parentId);
  if (depth >= MAX_DEPTH) throw new BoardError('層は3段までです');
  const layer: Layer = { id: newId(), name: cleanName(name), collapsed: false, layers: [], sessionIds: [] };
  container.layers.push(layer);
  return { board, id: layer.id };
}

export function addSession(
  b: Board,
  containerId: string,
  init: { title: string; purpose?: string; background?: string; parentId?: string },
  afterSessionId?: string,
): Added {
  const board = structuredClone(b), { container } = find(board, containerId);
  const s: Session = {
    id: newId(), title: cleanName(init.title), purpose: init.purpose?.trim() ?? '', background: init.background?.trim() ?? '',
    parentId: init.parentId ?? null, claudeSessionId: randomUUID(), hasConversation: false, overviewRequested: false,
    tasks: null, status: 'idle', seen: true, decisions: [],
  };
  const at = afterSessionId ? container.sessionIds.indexOf(afterSessionId) : -1;
  container.sessionIds.splice(at < 0 ? container.sessionIds.length : at + 1, 0, s.id);
  board.sessions[s.id] = s;
  return { board, id: s.id };
}

export function rename(b: Board, id: string, name: string): Board {
  const board = structuredClone(b), n = cleanName(name), s = board.sessions[id];
  if (s) s.title = n;
  else find(board, id).container.name = n;
  return board;
}

export function move(b: Board, id: string, toContainerId: string, index: number): Board {
  const board = structuredClone(b), to = find(board, toContainerId);
  if (board.sessions[id]) {
    const from = find(board, findContainer(board, id).containerId).container;
    from.sessionIds = from.sessionIds.filter(x => x !== id);
    to.container.sessionIds.splice(index, 0, id);
    return board;
  }
  const { container: layer, parent } = find(board, id);
  if (!parent) throw new BoardError('repo は移動できません');
  if (contains(layer, toContainerId)) throw new BoardError('自分の中には移動できません');
  if (to.depth + height(layer) > MAX_DEPTH) throw new BoardError('層は3段までです');
  parent.layers = parent.layers.filter(l => l.id !== id);
  to.container.layers.splice(index, 0, layer);
  return board;
}

export function remove(b: Board, id: string): Board {
  const board = structuredClone(b);
  if (board.sessions[id]) {
    const c = find(board, findContainer(board, id).containerId).container;
    c.sessionIds = c.sessionIds.filter(x => x !== id);
    delete board.sessions[id];
    return board;
  }
  const { container, parent } = find(board, id);
  if (container.layers.length || container.sessionIds.length) throw new BoardError('中身のある層は削除できません');
  if (parent) parent.layers = parent.layers.filter(l => l.id !== id);
  else board.repos = board.repos.filter(r => r.id !== id);
  return board;
}

export function setCollapsed(b: Board, id: string, collapsed: boolean): Board {
  const board = structuredClone(b);
  find(board, id).container.collapsed = collapsed;
  return board;
}

export function ensureLayerPath(b: Board, repoId: string, names: string[]): Added {
  let board = b, id = repoId;
  for (const raw of names) {
    const name = cleanName(raw), same = find(board, id).container.layers.find(l => l.name === name);
    if (same) id = same.id;
    else ({ board, id } = addLayer(board, id, name));
  }
  return { board, id };
}
