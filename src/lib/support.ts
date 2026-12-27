/** What the help form and its route share. */

export const SUPPORT_KINDS = [
  { value: 'problem', label: 'Problem', prompt: 'What went wrong?', placeholder: 'What you were doing, and what happened instead' },
  { value: 'feature', label: 'Feature idea', prompt: 'What would help you?', placeholder: 'What you want to do, and how you manage it today' },
  { value: 'question', label: 'Question', prompt: 'What would you like to know?', placeholder: 'Ask us anything about Bagstack' },
] as const;

export type SupportKind = (typeof SUPPORT_KINDS)[number]['value'];

export const MESSAGE_MIN = 10;
export const MESSAGE_MAX = 4000;
export const TOO_SHORT = 'Please write a little more, so we can help.';
