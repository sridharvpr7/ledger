import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import App from '../App';

describe('financial record editing', () => {
  beforeEach(() => localStorage.clear());
  it('edits an unpaid bill and a loan', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Bills & reminders' })[0]);
    const bill = (await screen.findAllByRole('button', { name: /^Edit / }, { timeout: 10000 }))[0];
    fireEvent.click(bill);
    fireEvent.change(screen.getByLabelText('Bill name'), { target: { value: 'Updated bill' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save bill' }));
    expect(screen.getAllByText('Updated bill').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Loans & debts' })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Car loan' }, { timeout: 10000 }));
    fireEvent.change(screen.getByLabelText('Loan title'), { target: { value: 'Updated loan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save loan' }));
    expect(screen.getByText('Updated loan')).toBeInTheDocument();
  }, 30000);
});
