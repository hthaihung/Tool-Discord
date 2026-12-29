// discord.js-selfbot-v13 3.7.1 throws on message component types it does not know yet.
// The throw happens inside the gateway packet handler, so keep the raw data instead.
const BaseMessageComponent = require('discord.js-selfbot-v13/src/structures/BaseMessageComponent');

const create = BaseMessageComponent.create.bind(BaseMessageComponent);

BaseMessageComponent.create = (data, client) => {
  try {
    return create(data, client);
  } catch (err) {
    if (!/not a valid MessageComponentType/.test(err?.message)) throw err;
    return { type: data.type, data, toJSON: () => data };
  }
};
