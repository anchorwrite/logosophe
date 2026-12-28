import {isValidLanguageCode, type SupportedLanguageCode} from './languages';

// Change only translated routes; preserve the current page, query and fragment.
export function languagePath(path: string, language: SupportedLanguageCode): string {
  const match = path.match(/^\/([^/?#]+)(.*)$/);
  return match && isValidLanguageCode(match[1]) ? `/${language}${match[2]}` : path;
}
