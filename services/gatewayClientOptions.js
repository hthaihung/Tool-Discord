// The stream only needs voice states, its own member and the people in one voice channel.
// The library's defaults keep every user, member, presence and message a busy account sees,
// which filled the heap and crashed the process every couple of hours.
const { Options } = require('discord.js-selfbot-v13');

const isSelf = (item) => item.id === item.client.user?.id;

module.exports = {
  checkUpdate: false,
  makeCache: Options.cacheWithLimits({
    ...Options.defaultMakeCacheSettings,
    MessageManager: 0,
    PresenceManager: 0,
    ReactionManager: 0,
    ReactionUserManager: 0,
    UserManager: { maxSize: 1000, keepOverLimit: isSelf },
    GuildMemberManager: { maxSize: 100, keepOverLimit: isSelf },
  }),
};
