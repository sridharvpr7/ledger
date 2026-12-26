import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '../App';

describe('saving challenge workflow', () => {
  it('creates a challenge, saves a box and reverses it', async () => {
    localStorage.clear();
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Money saving challenge' })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'New challenge' }, { timeout: 10000 }));
    const dialog = screen.getByRole('dialog', { name: 'Create challenge' });
    fireEvent.change(within(dialog).getByLabelText('Template'), { target: { value: '1000' } });
    const firstAmount = within(dialog).getByLabelText('Box 1') as HTMLInputElement;
    const originalAmount = firstAmount.value;
    fireEvent.change(firstAmount, { target: { value: '1.5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save challenge' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('whole units');
    fireEvent.change(firstAmount, { target: { value: originalAmount } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save challenge' }));
    const box = await screen.findByRole('button', { name: /Box 1,.*pending/ });
    fireEvent.click(box);
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Confirm savings transfer' }))
      .getByRole('button', { name: 'Confirm transfer' }));
    expect(await screen.findByRole('button', { name: /Box 1,.*saved/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'View contribution history' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Reverse contribution' }))
      .getByRole('button', { name: 'Confirm reversal' }));
    expect(await screen.findByRole('button', { name: /Box 1,.*pending/ })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /Box 1,.*pending/ }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Confirm savings transfer' }))
      .getByRole('button', { name: 'Confirm transfer' }));
    await screen.findByRole('button', { name: /Box 1,.*saved/ });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete challenge' }))
      .getByRole('button', { name: 'Confirm delete' }));
    expect(await screen.findByText('No challenges yet. Create one to start saving.')).toBeInTheDocument();
  }, 30000);
});
