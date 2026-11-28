import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StageStatus } from './stage-status';

describe('StageStatus', () => {
  it('says nothing when there is nothing to say', () => {
    const { container } = render(<StageStatus notice={null} localMode={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('names an empty store and what to do next', () => {
    render(<StageStatus notice={{ kind: 'none_stored' }} localMode={false} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'No stored prices yet for these dates. Search a destination to price a trip now.',
    );
  });

  it('names a lookup that ran out of time', () => {
    render(<StageStatus notice={{ kind: 'timeout' }} localMode={false} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Live prices did not load in time. Try again in a moment.',
    );
  });

  it('dates old prices with the shared age wording', () => {
    render(<StageStatus notice={{ kind: 'aged', ageMs: 14 * 3_600_000 }} localMode={false} />);
    expect(screen.getByRole('status')).toHaveTextContent('Prices last checked 14 h ago.');
  });

  it('says plainly that this is a local run with no database', () => {
    render(<StageStatus notice={null} localMode />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Local mode: no database, prices are fetched live and kept in memory.',
    );
  });
});
