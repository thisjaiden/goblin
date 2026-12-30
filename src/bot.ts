const fs = require('fs');

// commontags allows more diverse usage of `` tags
const commontags = require('common-tags');
const stripIndents = commontags.stripIndents;

import {
    ActionRowBuilder, ActivityType, ButtonBuilder, ButtonStyle, Client, ColorResolvable,
    EmbedBuilder, EmbedFooterOptions, Guild, Message, NewsChannel, PermissionFlagsBits, TextChannel
} from 'discord.js';

import { translate_string } from "./lang";
import { commands } from "./commands";
import { handlePromise, reportError, safeListener } from "./errors";

export class Bot {
    // discord.js Client object used for interfacing with Discord
    private client: Client;
    // token needed to connect `client` to the Discord API
    private readonly token: string;

    // /remindeme reminders
    private reminders: Array<object>;
    // /poll data
    private poll_data: Array<object>;
    // /rps data
    private rps_games: Array<object>;
    // /admin reactionRoles data
    private reaction_roles: Array<object>;
    // /admin disableAnon data
    private disabled_anon: Array<String>;
    // /admin enableSnitching data
    private report_anon: Array<String>;
    // /rps elo
    private rps_data: Array<object>;

    constructor(client: Client, token: string) {
        this.client = client;
        this.token = token;
        this.reminders = get_or_init_file("data/reminders");
        this.poll_data = get_or_init_file("data/polls");
        this.disabled_anon = get_or_init_file("data/anon_blocked");
        this.report_anon = get_or_init_file("data/report_anon");
        this.reaction_roles = get_or_init_file("data/reaction_roles");
        this.rps_data = get_or_init_file("data/rps");

        this.rps_games = [];
        console.log(stripIndents`
            Constructed client.
            ========================================
            ${this.reminders.length} reminders
            ${this.poll_data.length} polls
            ${this.disabled_anon.length} anons disabled
            ${this.report_anon.length} anon snitchers
            ${this.reaction_roles.length} reaction roles
            ${this.rps_data.length} rps elo notes
            ========================================
        `);
    }

    /**
     * Runs all tasks required to get the bot fully functional, like scheduling repeat functions.
     */
    private startTasks() {
        // Set the status of the bot to update every 2 mins with the amount of servers Goblin is in.
        setInterval(safeListener("interval:activity", () => {
            this.client.user.setActivity(`${this.client.guilds.cache.size} servers | /help`, {type: ActivityType.Watching});
        }), 120_000);

        // Autosave data that might be needed between restarts every 5 mins.
        setInterval(safeListener("interval:autosave", () => {
            fs.writeFileSync(
                `data/reminders.json`,
                JSON.stringify(this.reminders)
            );
            fs.writeFileSync(
                `data/polls.json`,
                JSON.stringify(this.poll_data)
            );
            fs.writeFileSync(
                `data/anon_blocked.json`,
                JSON.stringify(this.disabled_anon)
            );
            fs.writeFileSync(
                `data/report_anon.json`,
                JSON.stringify(this.report_anon)
            );
            fs.writeFileSync(
                `data/reaction_roles.json`,
                JSON.stringify(this.reaction_roles)
            );
            fs.writeFileSync(
                `data/rps.json`,
                JSON.stringify(this.rps_data)
            );
        }), 300_000);
        
        // Check reminders every min, and remind users if appropriate
        setInterval(safeListener("interval:reminders", () => {
            let current_time = new Date().getTime();
            let new_reminders = [];
            for (let i = 0; i < this.reminders.length; i++) {
                let this_reminder = this.reminders[i];
                if (this_reminder["when"] <= current_time) {
                    let chan = this.client.channels.resolve(this_reminder["channel_id"]) as TextChannel | null;
                    if (chan) {
                        handlePromise(
                            chan.send(`Hello ${this_reminder["user_atable"]}! This is your reminder! (${this_reminder["reminder"]})`),
                            "interval:reminders:send"
                        );
                        console.log(`A reminder has been sent and removed from the list!`);
                    }
                    else {
                        reportError("interval:reminders:resolve", new Error(`Could not resolve channel ${this_reminder["channel_id"]}`));
                    }
                }
                else {
                    new_reminders.push(this_reminder);
                }
            }
            this.reminders = new_reminders;
        }), 60_000);

        // Make sure slash commands are up to date
        this.slashCommands();

        console.log("Finished start tasks.");
    }

    /**
     * Adds all slash commands to the application command list. This respects similarity,
     * preventing long startup times while making sure everything is registered.
     */
    private slashCommands() {
        handlePromise(this.client.application.commands.set(commands()), "slashCommands:set");
    }

    /**
     * Starts up the bot, logging in and initalizing all functions.
     */
    public listen(): Promise<string> {
        this.client.on('ready', safeListener("client:ready", () => {
            this.startTasks();
        }));
        this.client.on('interactionCreate', safeListener("client:interactionCreate", async (interaction) => {
            if (interaction.isCommand()) {
                console.log(`Interaction begin: /${interaction.commandName}`);
                try {
                switch (interaction.commandName) {
                    case "hj":
                        await interaction.reply("https://www.youtube.com/watch?v=3bYXy1jT3m8");
                        break;
                    case "admin":
                        if (interaction.inGuild() == false) {
                            await interaction.reply(translate_string("admin.dm"));
                            return;
                        }
                        if (interaction.guild.members.resolve(interaction.user).roles.highest.permissions.has(PermissionFlagsBits.Administrator) || interaction.guild.ownerId == interaction.user.id) {
                            let section_response = interaction.options.data[0].value.toString(); 
                            if (section_response == "disableAnon") {
                                let already_disabled = false;
                                for (let i = 0; i < this.disabled_anon.length; i++) {
                                    if (this.disabled_anon[i] == interaction.guildId) {
                                        already_disabled = true;
                                    }
                                }
                                if (already_disabled == false) {
                                    this.disabled_anon.push(interaction.guildId);
                                    await interaction.reply({content: translate_string("admin.anon.disable"), ephemeral: true});
                                }
                                else {
                                    await interaction.reply({content: translate_string("admin.anon.disabled"), ephemeral: true});
                                }
                            }
                            else if (section_response == "enableAnon") {
                                let new_state = [];
                                for (let i = 0; i < this.disabled_anon.length; i++) {
                                    if (this.disabled_anon[i] == interaction.guildId) {
                                        await interaction.reply({content: translate_string("admin.anon.enable"), ephemeral: true});
                                    }
                                    else {
                                        new_state.push(this.disabled_anon[i]);
                                    }
                                }
                                this.disabled_anon = new_state;
                            }
                            else if (section_response == "enableSnitching") {
                                let already_enabled = false;
                                for (let i = 0; i < this.report_anon.length; i++) {
                                    if (this.report_anon[i] == interaction.guildId) {
                                        already_enabled = true;
                                    }
                                }
                                if (already_enabled == false) {
                                    this.report_anon.push(interaction.guildId);
                                    await interaction.reply({content: translate_string("admin.snitching.enable")});
                                }
                                else {
                                    await interaction.reply({content: translate_string("admin.snitching.enabled"), ephemeral: true});
                                }
                            }
                            else if (section_response == "disableSnitching") {
                                let new_state = [];
                                for (let i = 0; i < this.report_anon.length; i++) {
                                    if (this.report_anon[i] == interaction.guildId) {
                                        await interaction.reply({content: translate_string("admin.snitching.disable")});
                                    }
                                    else {
                                        new_state.push(this.report_anon[i]);
                                    }
                                }
                                this.report_anon = new_state;
                            }
                            else if (section_response == "help") {
                                await interaction.reply({content: translate_string("admin.help.text"), ephemeral: true});
                            }
                            else {
                                if (section_response.split(" ")[0] == "removeMessages") {
                                    let messages = (await interaction.channel.messages.fetch({"limit": parseInt(section_response.split(" ")[1])}));
                                    messages.forEach((message) => {
                                        handlePromise(interaction.channel.messages.delete(message), "command:admin:removeMessages:delete");
                                    });
                                    await interaction.reply({content: "Deleted.", ephemeral: true});
                                }
                                else if (section_response.split(" ")[0] == "reactionRoles") {
                                    let buttons = [];
                                    if (section_response.split(" ").length < 2) {
                                        await interaction.reply(translate_string("admin.roles.arguments"));
                                        return;
                                    }
                                    let content = section_response.split(" ")[1];
                                    for (let i = 0; i < content.split(">").length - 1; i++) {
                                        console.log(`Attempting to resolve ${content.split(">")[i]} via ${content.split(">")[i].replace("<@&", "")}.`);
                                        let role = interaction.guild.roles.resolve(content.split(">")[i].replace("<@&", ""));
                                        let new_button = new ButtonBuilder();
                                        let id = `role|${randZeroToMax(999_999_999_999)}`;
                                        new_button.setCustomId(id);
                                        new_button.setStyle(ButtonStyle.Primary);
                                        new_button.setLabel(role.name);
                                        console.log(`Registered reaction role button: ${JSON.stringify(new_button.toJSON())}`);
                                        buttons.push(new_button);
                                        this.reaction_roles.push({
                                            button_id: id,
                                            guild_id: interaction.guildId,
                                            role_id: role.id
                                        });
                                    }
                                    let rows = [];
                                    for (let i = 0; i < buttons.length; i += 5) {
                                        rows.push(new ActionRowBuilder());
                                    }
                                    for (let i = 0; i < buttons.length; i++) {
                                        rows[Math.floor(i/5)].addComponents(buttons[i]);
                                    }
                                    await interaction.reply({content: translate_string("admin.roles.text"), components: rows});
                                }
                                else {
                                    await interaction.reply({content: translate_string("admin.unknown"), ephemeral: true});
                                }
                            }
                        }
                        else {
                            await interaction.reply({content: translate_string("admin.permission"), ephemeral: true});
                            return;
                        }
                        break;
                    case "anon":
                        if (interaction.inGuild() == false) {
                            await interaction.reply("You can't anon post in DMs.");
                            return;
                        }
                        for (let i = 0; i < this.disabled_anon.length; i++) {
                            if (this.disabled_anon[i] == interaction.guildId) {
                                await interaction.reply({"content": translate_string("anon.disabled"), "ephemeral": true});
                                return;
                            }
                        }
                        await handlePromise(interaction.reply({"content": translate_string("anon.sent"), "ephemeral": true}), "command:anon:reply");
                        
                        let post_options = interaction.options;

                        for (let i = 0; i < post_options.data[0].value.toString().split(" ").length; i++) {
                            for (let j = 0; j < concerning_words.length; j++) {
                                if (post_options.data[0].value.toString().split(" ")[i] == concerning_words[j]) {
                                    // THIS POST CONTAINS POTENTIALLY SENSITIVE CONTENT
                                    console.log("An anon message contained potentially concerning phrases.");
                                    let server_reports = false;
                                    for (let k = 0; k < this.report_anon.length; k++) {
                                        if (this.report_anon[k] == interaction.guildId) {
                                            server_reports = true;
                                        }
                                    }
                                    if (server_reports) {
                                        console.log("The server with this message reported it to the server owner.");
                                        console.log(`${interaction.user.toString()}|${interaction.user.id}: (${post_options.data[0].value})`);
                                        const owner = await handlePromise(interaction.guild.fetchOwner(), "command:anon:snitch:fetchOwner");
                                        if (owner) {
                                            await handlePromise(owner.send(translate_string("snitch.text")), "command:anon:snitch:send");
                                            await handlePromise(owner.send(`${interaction.user.toString()}|${interaction.user.id}: (${post_options.data[0].value})`), "command:anon:snitch:send");
                                        }
                                    }
                                    else {
                                        console.log("The server with this message has snitching disabled.");
                                    }
                                }
                            }
                        }

                        let webhooks = (await interaction.guild.fetchWebhooks());
                        let contains_goblin_hook = false;
                        let has_name = false;
                        let anon_name = "Anon";
                        if (interaction.options.data.length > 1) {
                            has_name = true;
                        }
                        if (has_name) {
                            anon_name = interaction.options.data[1].value as string;
                        }
                        for (const hook of webhooks.values()) {
                            if (hook.owner?.id == this.client.user.id) {
                                contains_goblin_hook = true;
                                await hook.edit({channel: interaction.channelId});
                                await hook.edit({name: anon_name});
                                let cleaned_output = post_options.data[0].value.toString();
                                // prevent mentions
                                console.log(cleaned_output);
                                cleaned_output = cleaned_output.replace("<@", "<");

                                await hook.send(`${cleaned_output}`);
                            }
                        }
                        let chan = interaction.channel as TextChannel | NewsChannel;
                        if (!contains_goblin_hook) {
                            let new_webhook = await chan.createWebhook({
                                name: anon_name,
                                avatar: "https://cdn.discordapp.com/attachments/882260949006966826/891006265923354634/image0.gif"
                            });
                            await new_webhook.send(`${post_options.data[0].value}`);
                        }
                        break;
                    case "poll":
                        // Prevents polls in DMs with Goblin Child
                        if (interaction.inGuild() == false) {
                            await interaction.reply(translate_string("poll.dms"));
                            return;
                        }

                        // Get interaction arguments
                        let poll_options = interaction.options;
                        // String of poll question
                        let poll_question;
                        // Strings of possible poll answers
                        let poll_responses = [];
                        // Seperate arguments into `poll_question` and `poll_responses`
                        poll_options.data.forEach((option) => {
                            if (option.name == "question") {
                                poll_question = option.value;
                            }
                            else {
                                poll_responses.push(option.value);
                            }
                        });

                        let buttons = new ActionRowBuilder<ButtonBuilder>();
                        let visuals = new EmbedBuilder();
                        let tmp_text = "";
                        let val_tmp = [];
                        let out_btns = [];
                        poll_responses.forEach((response) => {
                            let new_button = new ButtonBuilder();
                            let cid = `poll|${randZeroToMax(999_999_999_999)}`
                            out_btns.push({customId: cid, label: response});
                            new_button.setCustomId(cid);
                            new_button.setStyle(ButtonStyle.Primary);
                            new_button.setLabel(response);
                            console.log(`Registered button for this poll: ${JSON.stringify(new_button.toJSON())}`);
                            buttons.addComponents(new_button);
                            tmp_text = tmp_text + response;
                            tmp_text = tmp_text + ": 0\n";
                            val_tmp.push([]);
                        });
                        visuals.setTitle(poll_question);
                        visuals.setDescription(tmp_text);
                        visuals.setFooter({text: "make your own with /poll!"});
                        await interaction.reply({embeds: [visuals], components: [buttons]});
                        let msg = await interaction.fetchReply();
                        this.poll_data.push({
                            buttons: out_btns,
                            message_id: msg.id,
                            question: poll_question,
                            voted: val_tmp
                        });
                        break;
                    case "balls":
                        let message = new EmbedBuilder();
                        message.setTitle("balls");
                        message.setDescription("balls");
                        message.setFooter({text: "balls"});
                        message.setImage(translate_string("balls.url"));
                        message.setThumbnail(translate_string("balls.url"));
                        await interaction.reply({embeds: [message]});
                        break;
                    case "roll":
                        let num_sides: number;
                        let num_dice: number;
                        interaction.options.data.forEach((option) => {
                            if (option.name == "sides") {
                                num_sides = option.value as number;
                            }
                            else if (option.name == "amount") {
                                if (typeof option.value == "number") {
                                    num_dice = option.value as number;
                                }
                                else {
                                    num_dice = 1;
                                }
                            }
                        });
                        if (num_dice == undefined) {
                            num_dice = 1;
                        }
                        console.log(`num_dice = ${JSON.stringify(num_dice)}`);
                        let rolls = [];
                        for (let i = 0; i < num_dice; i++) {
                            rolls.push(randZeroToMax(num_sides) + 1);
                        }
                        let roll_message = new EmbedBuilder();
                        if (num_dice > 1) {
                            roll_message.setTitle("Your Dice Rolls");
                            roll_message.setDescription(`${num_dice}d${num_sides}: ${rolls}\nSum of dice: ${rolls.reduce((partialSum, a) => partialSum + a, 0)}`);
                        }
                        else {
                            roll_message.setTitle("Your Dice Roll");
                            roll_message.setDescription(`1d${num_sides}: ${rolls[0]}`);
                        }
                        await interaction.reply({embeds: [roll_message]});
                        break;
                    case "remindme":
                        let reminder = {};
                        let reminder_options = interaction.options;
                        let time_amount;
                        let time_unit;
                        let text;
                        reminder_options.data.forEach((option) => {
                            if (option.name == "time") {
                                time_amount = option.value;
                            }
                            else if (option.name == "unit") {
                                time_unit = option.value;
                            }
                            else if (option.name == "reminder") {
                                text = option.value;
                            }
                        });
                        if (time_unit == "minutes") {
                            reminder["when"] = new Date().getTime() + (1000 * 60 * time_amount);
                        }
                        if (time_unit == "hours") {
                            reminder["when"] = new Date().getTime() + (1000 * 60 * 60 * time_amount);
                        }
                        if (time_unit == "days") {
                            reminder["when"] = new Date().getTime() + (1000 * 60 * 60 * 24 * time_amount);
                        }
                        reminder["user_atable"] = interaction.user.toString();
                        reminder["channel_id"] = interaction.channelId;
                        reminder["reminder"] = text;
                        await interaction.reply({content: `Reminder set! \nYou will be reminded in ${time_amount} ${time_unit}.`});
                        this.reminders.push(reminder);
                        console.log(`Reminder added. Current count: ${this.reminders.length}`);
                        break;
                    case "invite":
                        await interaction.reply(
                            {
                                embeds: [
                                    new EmbedBuilder()
                                        .setTitle("Add Goblin Child!")
                                        .setDescription("You can invite Goblin Child by clicking the button below.")
                                ],
                                components: [
                                    new ActionRowBuilder<ButtonBuilder>().addComponents(
                                        new ButtonBuilder()
                                            .setStyle(ButtonStyle.Link)
                                            .setLabel("Invite me!")
                                            .setURL("https://discord.com/oauth2/authorize?client_id=763525517931839520&permissions=8&scope=bot%20applications.commands")
                                    )
                                ]
                            }
                        );
                        break;
                    case "flavor":
                        let repo = translate_string("flavor.flavor");
                        let attribute = "";
                        let attribute_footer: EmbedFooterOptions | null = null;
                        let attribute_seed = randZeroToMax(1000);
                        if (attribute_seed == 0) {
                            attribute = " potentially ";
                            attribute_footer = {text: "Rare flavor!"};
                        }
                        if (attribute_seed == 1) {
                            attribute = " devastated about being ";
                            attribute_footer = {text: "Rare flavor!"};
                        }
                        if (attribute_seed == 2) {
                            attribute = " not ";
                            attribute_footer = {text: "Rare flavor!"};
                        }
                        if (attribute_seed == 3) {
                            attribute = " artifically ";
                            attribute_footer = {text: "Rare flavor!"};
                        }
                        if (attribute_seed > 3 && attribute_seed <= 8) {
                            attribute_footer = {text: "Rare flavor! (Atomic!)"};
                            repo = translate_string("flavor.atomic");
                            break;
                        }
                        await interaction.reply({embeds: [
                            new EmbedBuilder()
                                .setTitle(translate_string("flavor.title"))
                                .setDescription(`"${interaction.user}${translate_string("flavor.text")}${attribute}__${repo[0]}__"`)
                                .setColor(repo[1] as ColorResolvable)
                                .setFooter(attribute_footer)
                        ]});
                        break;
                    case "rps":
                        if (interaction.options.data[0].user.bot) {
                            await interaction.reply("You can't challenge a bot to RPS! (weirdo...)");
                            return;
                        }
                        if (interaction.options.data[0].user.id == interaction.user.id) {
                            await interaction.reply("You can't challenge yourself to RPS, idiot.");
                            return;
                        }
                        let rps_instance = {};
                        rps_instance["rock"] = "rps|" + randZeroToMax(999_999_999_999);
                        rps_instance["paper"] = "rps|" + randZeroToMax(999_999_999_999);
                        rps_instance["scissors"] = "rps|" + randZeroToMax(999_999_999_999);
                        rps_instance["challenger"] = interaction.user.id;
                        rps_instance["challenged"] = interaction.options.data[0].user.id;
                        rps_instance["result_challenger"] = 0;
                        rps_instance["result_challenged"] = 0;
                        await interaction.reply({
                            embeds: [
                                new EmbedBuilder()
                                    .setTitle("Rock, Paper, Scissors, Shoot!")
                                    .setDescription(`<@${rps_instance["challenged"]}>, you have been challenged to RPS by ${interaction.user.toString()}`)
                                    .setFooter({text: "challenge someone else with /rps"})
                            ],
                            components: [
                                new ActionRowBuilder<ButtonBuilder>().addComponents([
                                    new ButtonBuilder()
                                        .setLabel("Rock")
                                        .setStyle(ButtonStyle.Secondary)
                                        .setCustomId(rps_instance["rock"]),
                                    new ButtonBuilder()
                                        .setLabel("Paper")
                                        .setStyle(ButtonStyle.Primary)
                                        .setCustomId(rps_instance["paper"]),
                                    new ButtonBuilder()
                                        .setLabel("Scissors")
                                        .setStyle(ButtonStyle.Danger)
                                        .setCustomId(rps_instance["scissors"])
                                ])
                            ]
                        });
                        let rps_msg = await interaction.fetchReply();
                        rps_instance["message_id"] = rps_msg.id;
                        this.rps_games.push(rps_instance);
                        break;
                    case "feedback":
                        console.log("Feedback received!");
                        console.log(`(${interaction.options.data[0].value})`);
                        let fbtm = get_or_init_file("data/feedback");
                        fbtm.push(interaction.options.data[0].value);
                        fs.writeFileSync(
                            `data/feedback.json`,
                            JSON.stringify(fbtm)
                        );
                        await interaction.reply({content: translate_string("feedback.text")});
                        break;
                    case "help":
                        let snitch_status = translate_string("help.snitch.disabled");   
                        for (let i = 0; i < this.report_anon.length; i++) {
                            if (this.report_anon[i] == interaction.guildId) {
                                snitch_status = translate_string("help.snitch.enabled");
                            }
                        }
                        await interaction.reply(
                            {
                                embeds: [
                                    new EmbedBuilder()
                                        .setTitle(`Goblin Child v${translate_string("bot.version")}`)
                                        .setDescription(translate_string("help.text"))
                                        .setFooter({text: `${translate_string("help.snitch.pre")}${snitch_status}${translate_string("help.snitch.post")}`})
                                ]
                            }
                        );
                        break;
                    case "eightball":
                        let response = translate_string("eightball.response");
                        await interaction.reply(
                            {
                                embeds: [
                                    new EmbedBuilder()
                                        .setTitle(`${interaction.user.username}${translate_string("eightball.title")}${translate_string("format.quote.left")}${interaction.options.data[0].value}${translate_string("format.quote.right")}`)
                                        .setDescription(`${translate_string("eightball.text")}"${response[0]}"`)
                                        .setColor(response[1])
                                ]
                            }
                        );
                        break;
                    case "game":
                        await interaction.reply(
                            {
                                embeds: [
                                    new EmbedBuilder()
                                        .setTitle(`${interaction.user.username}${translate_string("game.title")}`)
                                        .setDescription(`${translate_string("game.description")}${translate_string("game.url")}`)
                                        .setURL(translate_string("game.url"))
                                        .setColor("#8B4513")
                                ]
                            }
                        );
                        break;
                    case "rating":
                        // This is inefficent and bad. Don't care!
                        let ratings = [];
                        this.rps_data.forEach((game) => {
                            let challenger_index = -1;
                            let challenged_index = -1;
                            //console.log(game);
                            for (let i = 0; i < ratings.length; i++) {
                                if (ratings[i][0] == game["challenger"]) {
                                    challenger_index = i;
                                }
                                if (ratings[i][0] == game["challenged"]) {
                                    challenged_index = i;
                                }
                            }
                            if (challenger_index == -1) {
                                //console.log("No user " + game["challenger"] + ", creating them!");
                                ratings.push([game["challenger"], 400]);
                                challenger_index = ratings.length - 1;
                            }
                            if (challenged_index == -1) {
                                //console.log("No user " + game["challenged"] + ", creating them!");
                                ratings.push([game["challenged"], 400]);
                                challenged_index = ratings.length - 1;
                            }
                            //console.log("Indexes: " + challenger_index + "," + challenged_index);
                            if (game["winner"] == "challenged") {
                                ratings[challenged_index][1] += (Math.max((ratings[challenger_index][1] - ratings[challenged_index][1]) / 2, 50))
                                ratings[challenger_index][1] -= (Math.max((ratings[challenged_index][1] - ratings[challenger_index][1]) / 2, 50))
                            }
                            if (game["winner"] == "challenger") {
                                ratings[challenged_index][1] -= (Math.max((ratings[challenger_index][1] - ratings[challenged_index][1]) / 2, 50))
                                ratings[challenger_index][1] += (Math.max((ratings[challenged_index][1] - ratings[challenger_index][1]) / 2, 50))
                            }
                            return;
                        });
                        //console.log(ratings);
                        let user_rating = -1;
                        let highest_rating = 400;
                        let lowest_rating = 400;
                        for (let i = 0; i < ratings.length; i++) {
                            console.log(interaction.user.id);
                            if (ratings[i][0] == interaction.user.id) {
                                user_rating = ratings[i][1];
                            }
                            if (ratings[i][1] > highest_rating) {
                                highest_rating = ratings[i][1];
                            }
                            if (ratings[i][1] < lowest_rating) {
                                lowest_rating = ratings[i][1];
                            }
                        }
                        if (user_rating == -1) {
                            await interaction.reply({content: "You have not been rated yet. Play rock paper siscors against other people to get a rating!"});
                        }
                        else {
                            await interaction.reply({embeds: [
                                new EmbedBuilder()
                                    .setTitle(interaction.user.username + "'s RPS Elo")
                                    .setDescription("Your rating is " + user_rating + "! The highest current rating of anyone is " + highest_rating + " and the lowest is " + lowest_rating + ".")
                                    .setFooter({text:"Base ELO is 400. Gain ELO by playing against other players and winning!"})
                            ]});
                        }
                        break;
                    default:
                        console.error("Encountered an interaction for a command that wasn't avalable!");
                        break;
                }
                }
                catch (error) {
                    reportError(`command:${interaction.commandName}`, error);
                }
                console.log(`Interaction end: /${interaction.commandName}`);
            }
            if (interaction.isButton()) {
                console.log(`Button interaction (customId: ${interaction.customId})`);
                const buttonAction = interaction.customId.split("|")[0];
                try {
                switch (buttonAction) {
                    case "role":
                        for (const rrole of this.reaction_roles) {
                            if (rrole["button_id"] == interaction.customId) {
                                const member = this.client.guilds.resolve(rrole["guild_id"]).members.resolve(interaction.user);
                                const role = interaction.guild.roles.resolve(rrole["role_id"]);
                                if (member.roles.cache.has(rrole["role_id"])) {
                                    await member.roles.remove(role);
                                    console.log("Role removed via reaction roles.");
                                    await interaction.reply({ephemeral: true, content: translate_string("role.remove")});
                                }
                                else {
                                    await member.roles.add(role);
                                    console.log("Role given via reaction roles.");
                                    await interaction.reply({ephemeral: true, content: translate_string("role.grant")});
                                }
                            }
                        }
                        break;
                    case "rps":
                        let new_games_list = [];
                        try {
                        for (const game of this.rps_games) {
                            new_games_list.push(game);
                            if (interaction.message.id == game["message_id"]) {
                                let interaction_user = "none";
                                if (interaction.user.id == game["challenger"]) {
                                    interaction_user = "result_challenger";
                                }
                                else if (interaction.user.id == game["challenged"]) {
                                    interaction_user = "result_challenged";
                                }
                                if (interaction_user == "none") {
                                    await handlePromise(
                                        interaction.reply({ephemeral: true, content: "This game doesn't involve *you*. >:("}),
                                        "button:rps:reply"
                                    );
                                    continue;
                                }
                                else {
                                    if (game[interaction_user] != 0) {
                                        await handlePromise(
                                            interaction.reply({ephemeral: true, content: "You've already made your choice idiot :P"}),
                                            "button:rps:reply"
                                        );
                                        continue;
                                    }
                                    switch (interaction.customId) {
                                        case game["rock"]:
                                            game[interaction_user] = 1;
                                            break;
                                        case game["paper"]:
                                            game[interaction_user] = 2;
                                            break;
                                        case game["scissors"]:
                                            game[interaction_user] = 3;
                                            break;
                                    }
                                    if (game["result_challenger"] != 0 && game["result_challenged"] != 0) {
                                        // game finished, show results and remove from list of wip games
                                        new_games_list.pop();
                                        let convert_a = num_to_word_rps(game["result_challenger"]);
                                        let convert_b = num_to_word_rps(game["result_challenged"]);
                                        let winner = "challenger";
                                        if (game["result_challenger"] == game["result_challenged"]) {
                                            await handlePromise(
                                                interaction.reply(`Both <@${game["challenger"]}> and <@${game["challenged"]}> chose ${convert_a}. TIED!`),
                                                "button:rps:reply"
                                            );
                                            this.rps_data.push({
                                                challenger: game["challenger"],
                                                challenged: game["challenged"],
                                                winner: "tied",
                                                timestamp: new Date().getTime()
                                            });
                                            continue;
                                        }
                                        else if (game["result_challenger"] == 1 && game["result_challenged"] == 2) {
                                            // r v p
                                            await handlePromise(
                                                interaction.reply(`<@${game["challenger"]}> chose ${convert_a}, but <@${game["challenged"]}> chose ${convert_b}.`),
                                                "button:rps:reply"
                                            );
                                            winner = "challenged";
                                        }
                                        else if (game["result_challenger"] == 1 && game["result_challenged"] == 3) {
                                            // r v s
                                            await handlePromise(
                                                interaction.reply(`<@${game["challenger"]}> chose ${convert_a}, beating <@${game["challenged"]}>'s ${convert_b}.`),
                                                "button:rps:reply"
                                            );
                                        }
                                        else if (game["result_challenger"] == 2 && game["result_challenged"] == 1) {
                                            // p v r
                                            await handlePromise(
                                                interaction.reply(`<@${game["challenger"]}> chose ${convert_a}, beating <@${game["challenged"]}>'s ${convert_b}.`),
                                                "button:rps:reply"
                                            );
                                        }
                                        else if (game["result_challenger"] == 2 && game["result_challenged"] == 3) {
                                            // p v s
                                            await handlePromise(
                                                interaction.reply(`<@${game["challenger"]}> chose ${convert_a}, but <@${game["challenged"]}> chose ${convert_b}.`),
                                                "button:rps:reply"
                                            );
                                            winner = "challenged";
                                        }
                                        else if (game["result_challenger"] == 3 && game["result_challenged"] == 1) {
                                            // s v r
                                            await handlePromise(
                                                interaction.reply(`<@${game["challenger"]}> chose ${convert_a}, but <@${game["challenged"]}> chose ${convert_b}.`),
                                                "button:rps:reply"
                                            );
                                            winner = "challenged";
                                        }
                                        else if (game["result_challenger"] == 3 && game["result_challenged"] == 2) {
                                            // s v p
                                            await handlePromise(
                                                interaction.reply(`<@${game["challenger"]}> chose ${convert_a}, beating <@${game["challenged"]}>'s ${convert_b}.`),
                                                "button:rps:reply"
                                            );
                                        }
                                        this.rps_data.push({
                                            challenger: game["challenger"],
                                            challenged: game["challenged"],
                                            winner: winner,
                                            timestamp: new Date().getTime()
                                        });
                                        continue;
                                    }
                                    else {
                                        await handlePromise(
                                            interaction.reply({ephemeral: true, content: "Final decision submitted."}),
                                            "button:rps:reply"
                                        );
                                        continue;
                                    }
                                }
                            }
                        }
                        }
                        finally {
                            this.rps_games = new_games_list;
                        }
                        break;
                    default:
                        console.error("Encountered a button interaction for a command that wasn't avalable!");
                        break;
                }
                }
                catch (error) {
                    reportError(`button:${buttonAction}`, error);
                }
            }
        }));
        this.client.on('guildCreate', safeListener("client:guildCreate", (guild: Guild) => {
            console.log(`Goblin was invited to a new guild! (${guild.name} with ${guild.memberCount} members)`);
        }));
        this.client.on('guildDelete', safeListener("client:guildDelete", (guild: Guild) => {
            console.log(`Goblin was removed from a guild... (${guild.name})`)
        }));
        return this.client.login(this.token);
    }
}

/**
 * Generates a random number between 0 and max, [inclusive, exclusive)
 * @param max - The maximum number to generate (exclusive)
 * @returns The number generated
 */
 function randZeroToMax(max: number): number {
    return Math.floor(Math.random() * Math.floor(max));
}

const concerning_words = [
    "ending",
    "cut",
    "cutter",
    "cutting",
    "suicide",
    "suicidal",
    "kill",
    "killing",
    "killer",
    "bomb",
    "bombing",
    "bomber",
    "terrorist"
];

function num_to_word_rps(number: number): string {
    switch (number) {
        case 0:
            return "NO CHOICE";
        case 1:
            return "rock";
        case 2:
            return "paper";
        case 3:
            return "scissors";
        default:
            return "UNKNOWN INDEX";
    }
}

function get_or_init_file(filename: string): any {
    try {
        return JSON.parse(fs.readFileSync(`${filename}.json`, 'utf8'));
    }
    catch (_e) {
        // This almost certainly is an error in finding `filename.json` *or* that it does not
        // contain valid JSON. Remaking the file with an empty list is the best and easiest option.
        fs.writeFileSync(`${filename}.json`, "[]");
        return get_or_init_file(filename);
    }
}
