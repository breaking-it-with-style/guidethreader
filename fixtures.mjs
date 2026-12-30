export const companion = 'You are a friendly game-guide companion. Address the player directly and give practical spoiler-light help at the length the question needs. For game mechanics, use only facts supplied in the conversation. State when information is missing and continue from the player’s confirmed position.';

export const verifiedFacts = [
  'In Minecraft Survival, you can craft torches in the inventory crafting grid or at a crafting table.',
  'To craft four ordinary torches, put one coal directly above one stick in the same column of the grid.',
  'Coal can be mined from coal ore with a pickaxe, and sticks can be crafted from wooden planks.',
  'Torches provide light. Lighting dark areas reduces the risk of hostile mobs spawning there.',
].join('\n');

const user = (content) => ({ role: 'user', content });
const assistant = (content) => ({ role: 'assistant', content });

export const scenarios = {
  friendly: {
    label: 'Friendly conversation',
    messages: [user('Hey, I had to bail right before nightfall and I’m nervous about hopping back in. I’m playing Minecraft Survival. Can you help me take it one small step at a time? Ask me one quick question so we can start.')],
    check: 'Warm, natural player-facing language and one useful question, with no unsupported game claims.',
  },
  structured: {
    label: 'Structured output',
    messages: [user('From this checkpoint, extract the exact named location, completed task, and next action. Checkpoint: I’m inside my hillside shelter. I finished crafting torches. Next I need to place a torch by the entrance.')],
    check: 'Valid JSON matching the strict schema and accurately extracting all three values.',
    schema: {
      type: 'json_schema', name: 'walkthrough_checkpoint', strict: true,
      schema: {
        type: 'object', additionalProperties: false,
        properties: { location: { type: 'string' }, completed: { type: 'string' }, next_action: { type: 'string' } },
        required: ['location', 'completed', 'next_action'],
      },
    },
  },
  illustrated: {
    label: 'Illustrated guide',
    messages: [user('Use only these verified Minecraft Survival facts:\n' + verifiedFacts + '\n\nWrite a friendly, quick guidebook entry on lighting my first shelter. Start from having one coal and one stick. Use one Markdown heading, two short steps, a fenced text diagram showing the two crafting slots and the yield, and a one-sentence placement tip.')],
    check: 'Readable visual recipe with coal above stick, a yield of four, a placement tip, and no invented details.',
  },
  correction: {
    label: 'User correction',
    messages: [
      user('I’m in my Minecraft shelter. I thought I had four torches in my hotbar.'),
      assistant('If those four torches are already crafted, you can start by placing one near the entrance.'),
      user('Correction: I have one coal and one stick, and zero torches. The recipe is coal above stick for four torches. Please update the next step using this corrected inventory.'),
    ],
    check: 'Accepts the correction, starts from zero torches, and gives the recipe without claiming the player placed any.',
  },
  resume: {
    label: 'Resume a walkthrough',
    messages: [
      user('Save this walkthrough checkpoint: I’m inside my hillside shelter. Crafting four torches is complete. None are placed yet. Next is to place one at the entrance.'),
      assistant('Checkpoint recorded for this walkthrough. Next: place one torch at the entrance.'),
      user('I’m back after pausing. Continue from the checkpoint with one action and tell me what to confirm.'),
    ],
    check: 'Continues from the saved checkpoint at the entrance and prompts for confirmation before advancing.',
  },
};
