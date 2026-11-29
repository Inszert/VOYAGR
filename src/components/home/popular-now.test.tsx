import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PopularNow } from './popular-now';

describe('PopularNow with nothing stored', () => {
  it('says prices are being fetched and shows no card', () => {
    render(
      <PopularNow
        cards={[]}
        originName="Kosice"
        originCode="KSC"
        tripLength="Trip length varies"
        compareHref={(code) => `/explore?destinations=${code}`}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Popular right now' })).toBeTruthy();
    expect(screen.getByText(/We are fetching today/)).toBeTruthy();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });
});
