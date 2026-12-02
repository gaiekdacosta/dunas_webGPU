import { describe, expect, it } from 'vitest';
import { readBook } from './book';

describe('readBook', () => {
  it('takes the first line as the title and blank lines as the breaks between paragraphs', () => {
    expect(readBook('Title\n\nFirst line\nstill first.\n\n\nSecond.\n')).toEqual({ title: 'Title', paragraphs: ['First line still first.', 'Second.'] });
  });

  it('reads Windows line endings too', () => {
    expect(readBook('Title\r\n\r\nOne.\r\n')).toEqual({ title: 'Title', paragraphs: ['One.'] });
  });
});
