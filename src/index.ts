import {
    Client,
    GatewayIntentBits,
    Partials,
    TextChannel,
    Message,
    EmbedBuilder,
  } from "discord.js";
  import "dotenv/config";
  
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Channel],
  });
  
  // =============================
  // CONFIG
  // =============================
  
  /** Channel that triggers the honeypot */
  const HONEYPOT_CHANNEL_ID = process.env.HONEYPOT_CHANNEL_ID || "";
  
  /** Only clean up these channels (leave empty to clean all channels) */
  const CLEANUP_CHANNEL_IDS: string[] = process.env.CLEANUP_CHANNEL_IDS
    ? process.env.CLEANUP_CHANNEL_IDS.split(",").map(id => id.trim())
    : [];
  
  /** How far back to delete messages (in milliseconds) */
  const LOOKBACK_MS = parseInt(process.env.LOOKBACK_HOURS || "1") * 60 * 60 * 1000;
  
  /** Ban user after triggering honeypot */
  const AUTO_BAN = process.env.AUTO_BAN === "true";
  
  /** Kick instead of ban (only applies if AUTO_BAN is true) */
  const KICK_INSTEAD_OF_BAN = process.env.KICK_INSTEAD_OF_BAN === "true";

  /** Timeout role ID to assign instead of banning/kicking */
  const TIMEOUT_ROLE_ID = process.env.TIMEOUT_ROLE_ID || "";

  /** Shame channel where users can request to be unbanned */
  const SHAME_CHANNEL_ID = process.env.SHAME_CHANNEL_ID || "";

  /** DM user before deleting their messages */
  const DM_USER = process.env.DM_USER !== "false";

  /** Channel ID to log actions to (leave empty to disable logging) */
  const LOG_CHANNEL_ID = process.env.LOG_CHANNEL_ID || "";

  /** Discord bot token */
  const BOT_TOKEN = process.env.BOT_TOKEN || "";
  
  // =============================
  // BOT LOGIC
  // =============================
  
  client.on("messageCreate", async (message: Message) => {
    if (message.author.bot) return;
  
    // Only act if message is in the honeypot
    if (message.channel.id !== HONEYPOT_CHANNEL_ID) return;
  
    const guild = message.guild;
    if (!guild) return;
  
    const targetUser = message.author;
    const targetMember = message.member;
    const targetUserId = targetUser.id;
    const cutoff = Date.now() - LOOKBACK_MS;
  
    console.log(`⚠️ Honeypot triggered by ${targetUser.tag} (${targetUserId})`);

    // Track stats for logging
    let totalMessagesDeleted = 0;
    let honeypotMessagesCount = 0;
    const channelsAffected: string[] = [];

    // =============================
    // DM the user
    // =============================
    if (DM_USER) {
      try {
        await targetUser.send(
          "⚠️ Your recent messages were removed because you triggered an automated spam protection system."
        );
      } catch {
        console.log("Could not DM the user.");
      }
    }

    // =============================
    // Count and cleanup honeypot messages
    // =============================
    try {
      const honeypotChannel = await guild.channels.fetch(HONEYPOT_CHANNEL_ID);
      if (honeypotChannel && honeypotChannel.isTextBased()) {
        const honeypotMsgs = await (honeypotChannel as TextChannel).messages.fetch({ limit: 100 });
        const honeypotToDelete = honeypotMsgs.filter(
          (m) => m.author?.id === targetUserId && m.createdTimestamp >= cutoff
        );
        honeypotMessagesCount = honeypotToDelete.size;

        if (honeypotToDelete.size > 0) {
          console.log(`🍯 Deleting ${honeypotToDelete.size} honeypot messages from ${targetUser.tag}`);
          await (honeypotChannel as TextChannel).bulkDelete(honeypotToDelete, true).catch(() => {});
        }
      }
    } catch (err) {
      console.log("Could not cleanup honeypot channel messages");
    }

    // =============================
    // Cleanup messages from other channels
    // =============================

    // Use all text-based channels if CLEANUP_CHANNEL_IDS is empty,
    // otherwise use only the specified channels
    const channels = guild.channels.cache.filter(
      (c) => c.isTextBased() &&
      (CLEANUP_CHANNEL_IDS.length === 0 || CLEANUP_CHANNEL_IDS.includes(c.id))
    );
  
    for (const [, channel] of channels) {
      const textChannel = channel as TextChannel;
  
      try {
        const msgs = await textChannel.messages.fetch({ limit: 100 });
  
        const toDelete = msgs.filter(
          (m) =>
            m.author?.id === targetUserId && m.createdTimestamp >= cutoff
        );
  
        if (toDelete.size > 0) {
          console.log(
            `🗑️ Deleting ${toDelete.size} messages from ${targetUser.tag} in #${textChannel.name}`
          );
          await textChannel.bulkDelete(toDelete, true).catch(() => {});
          totalMessagesDeleted += toDelete.size;
          channelsAffected.push(textChannel.name);
        }
      } catch (err) {
        console.log(`Permission error or issue in #${textChannel.name}`);
      }
    }
  
    // =============================
    // Auto-ban, kick, or timeout user
    // =============================
    let actionTaken = "None";
    if (targetMember) {
      // Priority: Timeout role > Ban/Kick > Nothing
      if (TIMEOUT_ROLE_ID) {
        try {
          await targetMember.roles.add(TIMEOUT_ROLE_ID);
          console.log(`⏱️ Added timeout role to ${targetUser.tag}`);
          actionTaken = "Timeout role added";
        } catch {
          console.log("Failed to add timeout role — missing permissions?");
          actionTaken = "Timeout role failed";
        }
      } else if (AUTO_BAN) {
        try {
          if (KICK_INSTEAD_OF_BAN) {
            await targetMember.kick("Triggered honeypot / spam detection");
            console.log(`👢 Kicked ${targetUser.tag}`);
            actionTaken = "Kicked";
          } else {
            await targetMember.ban({ reason: "Triggered honeypot / spam detection" });
            console.log(`⛔ Banned ${targetUser.tag}`);
            actionTaken = "Banned";
          }
        } catch {
          console.log(`${KICK_INSTEAD_OF_BAN ? "Kick" : "Ban"} failed — missing permissions?`);
          actionTaken = `${KICK_INSTEAD_OF_BAN ? "Kick" : "Ban"} failed`;
        }
      }
    }

    // =============================
    // Post to shame channel
    // =============================
    if (SHAME_CHANNEL_ID) {
      try {
        const shameChannel = await guild.channels.fetch(SHAME_CHANNEL_ID);
        if (shameChannel && shameChannel.isTextBased()) {
          const shameEmbed = new EmbedBuilder()
            .setTitle("🚨 Honeypot Triggered")
            .setColor(0xff6b6b)
            .setDescription(
              `${targetUser} triggered the spam detection honeypot.\n\n` +
              `**Action taken:** ${actionTaken}\n` +
              `**Honeypot messages:** ${honeypotMessagesCount}\n` +
              `**Other messages deleted:** ${totalMessagesDeleted}\n\n` +
              `If you believe this was a mistake, you can request to be unbanned here.`
            )
            .setTimestamp()
            .setFooter({ text: `User ID: ${targetUserId}` });

          await (shameChannel as TextChannel).send({
            content: `<@${targetUserId}>`,
            embeds: [shameEmbed]
          });
        }
      } catch (err) {
        console.log("Could not post to shame channel");
      }
    }

    // =============================
    // Post stats to honeypot channel
    // =============================
    try {
      const honeypotChannel = await guild.channels.fetch(HONEYPOT_CHANNEL_ID);
      if (honeypotChannel && honeypotChannel.isTextBased()) {
        const honeypotEmbed = new EmbedBuilder()
          .setTitle("🍯 Honeypot Activated")
          .setColor(0xffa500)
          .setDescription(
            `**${targetUser.tag}** posted here and triggered spam protection.\n\n` +
            `**Messages swallowed:** ${honeypotMessagesCount}\n` +
            `**Total messages deleted:** ${totalMessagesDeleted + honeypotMessagesCount}\n` +
            `**Action:** ${actionTaken}`
          )
          .setTimestamp();

        await (honeypotChannel as TextChannel).send({ embeds: [honeypotEmbed] });
      }
    } catch (err) {
      console.log("Could not send stats to honeypot channel");
    }

    // =============================
    // Log to channel
    // =============================
    if (LOG_CHANNEL_ID) {
      try {
        const logChannel = await guild.channels.fetch(LOG_CHANNEL_ID);
        if (logChannel && logChannel.isTextBased()) {
          const embed = new EmbedBuilder()
            .setTitle("🚨 Honeypot Triggered")
            .setColor(0xff0000)
            .setDescription(`**User:** ${targetUser.tag} (${targetUser.id})\n**Action:** ${actionTaken}`)
            .addFields(
              { name: "Honeypot Messages", value: honeypotMessagesCount.toString(), inline: true },
              { name: "Other Messages Deleted", value: totalMessagesDeleted.toString(), inline: true },
              { name: "Channels Affected", value: channelsAffected.length > 0 ? channelsAffected.join(", ") : "None", inline: true },
              { name: "Lookback Period", value: `${LOOKBACK_MS / (60 * 60 * 1000)} hour(s)`, inline: true }
            )
            .setTimestamp()
            .setFooter({ text: `User ID: ${targetUserId}` });

          await (logChannel as TextChannel).send({ embeds: [embed] });
        }
      } catch (err) {
        console.log("Could not send log message to log channel");
      }
    }
  });
  
  client.login(BOT_TOKEN);