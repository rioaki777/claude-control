import type { Answer, Board, Settings } from './types.ts';

export type Command =
  | { type: 'addRepo'; path: string }
  | { type: 'addLayer'; parentId: string; name: string }
  | { type: 'create'; containerId: string; title: string; purpose?: string; background?: string; prompt?: string }
  | { type: 'rename'; id: string; name: string }
  | { type: 'move'; id: string; to: string; index: number }
  | { type: 'remove'; id: string }
  | { type: 'collapse'; id: string; collapsed: boolean }
  | { type: 'open'; id: string }
  | { type: 'start'; ids: string[] }
  | { type: 'link'; url: string }
  | { type: 'overview'; id: string; purpose: string; background: string }
  | { type: 'answer'; id: string; decisionId: string; answer: Answer }
  | { type: 'settings'; settings: Partial<Settings> };

export type ServerMsg =
  | { type: 'board'; board: Board }
  | { type: 'snapshot' | 'output'; id: string; data: string }
  | { type: 'sound'; id: string; sound: 'attention' | 'done' };

export type ClientMsg =
  | { type: 'attach'; id: string; cols: number; rows: number }
  | { type: 'detach'; id: string }
  | { type: 'input'; id: string; data: string }
  | { type: 'resize'; id: string; cols: number; rows: number };
