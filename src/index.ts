import {
    Client,
    GatewayIntentBits,
    Partials,
    TextChannel,
    Message
  } from "discord.js";
  
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent
    ],
    partials: [Partials.Channel]
  });
  
  // CONFIG
  const HONEYPOT_CHANNEL_ID = "YOUR_CHANNEL_ID";
  const LOOKBACK_MS = 60 * 60 * 1000; // 1 hour
  
  client.on("messageCreate", async (message: Message) => {
    if (message.author.bot) return;
  
    // Trigger cleanup if the message is in the honeypot channel
    if (message.channel.id === HONEYPOT_CHANNEL_ID) {
      const targetUserId = message.author.id;
      const cutoff = Date.now() - LOOKBACK_MS;
  
      console.log(`⚠️ Honeypot triggered by user: ${targetUserId}`);
  
      const guild = message.guild;
      if (!guild) return;
  
      // Filter for text-based channels only
      const channels = guild.channels.cache.filter(
        (c) => c.isTextBased() && c.isTextBased()
      );
  
      for (const [, channel] of channels) {
        const textChannel = channel as TextChannel;
  
        try {
          const msgs = await textChannel.messages.fetch({ limit: 100 });
  
          const toDelete = msgs.filter(
            (m) =>
              m.author?.id === targetUserId &&
              m.createdTimestamp >= cutoff
          );
  
          if (toDelete.size > 0) {
            console.log(
              `🗑️ Deleting ${toDelete.size} messages in #${textChannel.name}`
            );
  
            // bulkDelete supports collections directly
            await textChannel.bulkDelete(toDelete, true).catch(() => {});
          }
        } catch (err) {
          // Ignore permission errors or other issues
          continue;
        }
      }
    }
  });
  
  client.login("YOUR_BOT_TOKEN");