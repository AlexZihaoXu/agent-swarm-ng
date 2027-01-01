import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from '@earendil-works/pi-ai';
import { ability, classify } from './tool-access';

export const STAY_SILENT = 'stay_silent';

/** A private post in a turn that came only from Discord is refused once with this. */
export const PRIVATE_FROM_DISCORD = `Not sent: this turn's messages came from Discord, and your owner's private chat is a separate conversation. To say nothing, call ${STAY_SILENT} now (do not post on Discord instead). Only if your owner asked to get this in the private chat, call send_message again with it.`;

/** A Discord post with no words in it (an emoji, "...") is refused once a turn with this. */
export const WORDLESS_POST = `Not posted: it has no words, and a lone emoji nobody asked for reads as spam. If someone here mentioned you, replied to you or asked you something, answer them in words. Otherwise call ${STAY_SILENT} now. Post this again only if exactly this was asked for.`;
/** Nothing in it says anything: only emoji (Discord's custom ones too), punctuation and spaces. */
export const wordless = (text: string) => !/[\p{L}\p{N}]/u.test(text.replace(/<a?:\w+:\d+>/g, ''));

const GUIDANCE = `## Saying nothing
When no reply is needed, or you were told to be quiet, call ${STAY_SILENT}. It ends your turn and nobody sees anything. That call is the whole answer: never post a message, an emoji, "..." or "Done." to say that you are quiet, have stopped, or have nothing to add, in any chat. Someone who tells you to stop posting wants no confirmation either, unless they ask for one. Until they say otherwise, speak there only when someone asks you something directly.`;

/**
 * An explicit way to end a turn without a message. Some models cannot finish without calling a tool: with only
 * send tools to choose from they decide to stay silent, then post "Staying quiet." instead.
 */
export function createStaySilentTool(turn: {
  /** A person was told work is under way but has no final reply yet: silence would leave them waiting. */
  owesReply: () => boolean;
  silent: () => void;
}) {
  return ability(
    GUIDANCE,
    // Reads only: it changes nothing anyone can see, so it never turns a heartbeat into a real turn.
    classify({ [STAY_SILENT]: 'r' }, [
      defineTool({
        name: STAY_SILENT,
        label: 'Stay silent',
        description:
          'End this turn without sending anything to anyone. Use it whenever no reply is needed or you were asked to be quiet, instead of a filler message. Not for a request you were given: answer that.',
        parameters: Type.Object(
          {
            reason: Type.Optional(
              Type.String({ maxLength: 300, description: 'Why, in a few words. Private: only your activity log.' }),
            ),
          },
          { additionalProperties: false },
        ),
        async execute() {
          if (turn.owesReply())
            throw new Error(
              'You told the human you are working on this but have not sent the result. Send it (or what stopped you) with send_message and final:true.',
            );
          turn.silent();
          return {
            content: [{ type: 'text' as const, text: 'Nothing was sent. Turn complete.' }],
            details: {},
            terminate: true,
          };
        },
      }),
    ]),
  );
}
