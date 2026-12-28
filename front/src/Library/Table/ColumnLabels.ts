import {useEffect, useState} from 'react';
import ColumnInterface from './Interface/ColumnInterface';

/** how columns are named in ER diagram and query builder - by name, by comment in database, or both */
export type ColumnLabelModeType = 'name' | 'comment' | 'both';
type LabelledColumnType = Pick<ColumnInterface, 'name' | 'type' | 'comment'>;

const STORAGE_KEY = 'column-labels';
export const COLUMN_LABEL_MODES: {mode: ColumnLabelModeType, label: string}[] = [
  {mode: 'name', label: 'Name'},
  {mode: 'comment', label: 'Comment'},
  {mode: 'both', label: 'Name + comment'},
];

const listeners = new Set<() => void>();
let current: ColumnLabelModeType = (() => {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return COLUMN_LABEL_MODES.find((item) => item.mode === stored)?.mode || 'name';
  } catch (e) {
    return 'name';
  }
})();

/** Chinese, Japanese, Korean and emoji characters take two cells of monospace font */
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const cellsOf = (character: string): number => WIDE.test(character) ? 2 : 1;

/** width of text in cells of monospace font */
export const textCells = (text: string): number => Array.from(text).reduce((sum, character) => sum + cellsOf(character), 0);

const shorten = (text: string, cells: number): string => {
  if (textCells(text) <= cells) return text;
  let result = '';
  let used = 1;
  for (const character of Array.from(text)) {
    used += cellsOf(character);
    if (used > cells) break;
    result += character;
  }
  return `${result.trimEnd()}…`;
};

/** text of column in one line, comment is shortened to maxCells; column without comment is shown by its name */
export const columnLabel = (column: LabelledColumnType, mode: ColumnLabelModeType, maxCells: number = Infinity): string => {
  const comment = (column.comment || '').replace(/\s+/g, ' ').trim();
  if (mode === 'name' || !comment) return column.name;
  const text = shorten(comment, maxCells);
  return mode === 'comment' ? text : `${column.name} · ${text}`;
};

/** tooltip - name, type and the whole comment */
export const columnTitle = (column: LabelledColumnType): string =>
  [`${column.name}${column.type ? `  ${column.type}` : ''}`, (column.comment || '').trim()].filter(Boolean).join('\n');

export const setColumnLabelMode = (mode: ColumnLabelModeType) => {
  current = mode;
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch (e) {
    // not remembered
  }
  listeners.forEach((listener) => listener());
};

/** chosen mode, the same in all open diagrams and query builders */
export const useColumnLabelMode = (): ColumnLabelModeType => {
  const [mode, setMode] = useState<ColumnLabelModeType>(current);
  useEffect(() => {
    const listener = () => setMode(current);
    listener();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return mode;
};
