/**
 * Textkanal aus guild/channels.
 *
 * hidden: Der eingeloggte User darf den Kanal in Discord nicht sehen. Der Bot schickt dann statt des Namens einen
 * Platzhalter (z. B. „(versteckter Channel)“). Solche Kanäle bleiben in den Auswahllisten, damit eine dort gespeicherte
 * Einstellung ausgewählt bleibt und beim Speichern nicht verloren geht — zum Auswählen angeboten werden sie nicht
 * (<option hidden disabled>). Wählt jemand sie trotzdem (z. B. per Entwicklertools), lehnt der Bot das ab.
 */
export type GuildChannel = { id: string; name: string; hidden?: boolean };
