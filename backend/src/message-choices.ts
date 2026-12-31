/**
 * Questions with buttons (docs/message-replies.md#questions-with-buttons): the short answers an agent offers with the
 * last message of its turn. The private chat stores them and shows buttons; elsewhere they are a numbered list.
 */
export const CHOICES = { min: 2, max: 4, text: 80 };
export const CHOICES_DESCRIPTION = `With final:true only: ${CHOICES.min} to ${CHOICES.max} short, clearly different answers to the one question in your text. Do not repeat them in the text, and no "Other": people can always write their own answer.`;

/** The tap came too late, or names no such question: said to the person as is. */
export class ChoiceError extends Error {
  constructor(
    readonly status: 400 | 409,
    message: string,
  ) {
    super(message);
  }
}

/** An agent's choices, checked: one line each, without what cannot be seen. */
export function checkChoices(input: string[], text: string, final: boolean) {
  if (!final) throw new Error('choices end your turn: send them with final:true, as your last message.');
  if (!text.trim()) throw new Error('Write the question in text; choices are only its answers.');
  const choices = input.map(choice => choice.replace(/[\p{Cc}\s]+/gu, ' ').trim());
  if (choices.length < CHOICES.min || choices.length > CHOICES.max || choices.some(choice => !choice))
    throw new Error(`choices: ${CHOICES.min} to ${CHOICES.max} answers, none empty.`);
  if (new Set(choices.map(choice => choice.toLowerCase())).size < choices.length)
    throw new Error('choices must differ from each other.');
  if (choices.some(choice => choice.length > CHOICES.text))
    throw new Error(`A choice is a few words, at most ${CHOICES.text} characters.`);
  return choices;
}

/** Stored choices; anything malformed (an imported file) reads as none. */
export function parseChoices(stored: unknown): string[] | undefined {
  if (typeof stored !== 'string') return undefined;
  try {
    return checkChoices(JSON.parse(stored), 'stored', true);
  } catch {
    return undefined;
  }
}

const numbered = (choices: string[]) => choices.map((choice, index) => `${index + 1}. ${choice}`);
/** Where there are no buttons (groups, agent threads, Discord): the question with its answers as a list. */
export const withChoiceList = (text: string, choices?: string[]) =>
  choices ? `${text.trimEnd()}\n\n${numbered(choices).join('\n')}` : text;
/** What the agent offered, for its own transcript and the activity log. */
export const offeredChoices = (choices?: string[]) =>
  choices ? `\n[Offered as buttons: ${numbered(choices).join(' · ')}]` : '';
