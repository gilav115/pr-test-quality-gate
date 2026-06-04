import { Config } from './types';
/**
 * Loads the user's config file and merges it over the defaults.
 * If the file does not exist, returns the defaults unchanged.
 * Arrays in the user config replace (not extend) the corresponding default arrays.
 */
export declare function loadConfig(configPath: string): Config;
