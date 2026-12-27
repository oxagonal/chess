/** The hosts the stand-ins answer (src/dev/answers.ts; the rest of a host's paths still go to the network). */
import { GAMES_DB_URL } from '../services/gamesdb';
import { OTB_EXPLORER_URL } from '../services/otbExplorer';
import { PROGRAM } from '../services/videoList';

export const OTB_HOST = new URL(OTB_EXPLORER_URL).hostname;
export const GAMES_DB_HOST = new URL(GAMES_DB_URL).hostname;
/** The program on this computer that keeps your video list. (Open the dev server at localhost, not 127.0.0.1.) */
export const VIDEOS_HOST = new URL(PROGRAM).hostname;
export const FAKED_HOSTS = new Set([OTB_HOST, GAMES_DB_HOST, VIDEOS_HOST, 'explorer.lichess.org', 'tablebase.lichess.ovh', 'lichess.org', 'api.chess.com']);
