/** The hosts the stand-ins answer (src/dev/answers.ts; the rest of a host's paths still go to the network). */
import { GAMES_DB_URL } from '../services/gamesdb';
import { OTB_EXPLORER_URL } from '../services/otbExplorer';

export const OTB_HOST = new URL(OTB_EXPLORER_URL).hostname;
export const GAMES_DB_HOST = new URL(GAMES_DB_URL).hostname;
export const FAKED_HOSTS = new Set([OTB_HOST, GAMES_DB_HOST, 'explorer.lichess.org', 'tablebase.lichess.ovh', 'lichess.org', 'api.chess.com']);
