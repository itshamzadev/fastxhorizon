import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NotificationProvider, useNotifier } from '../context/NotificationProvider';

const Buttons = () => {
  const { notify } = useNotifier();
  return ['First', 'Second', 'Third'].map(message => <button key={message} onClick={() => notify({ message })}>{`Say ${message}`}</button>);
};

test('every message is shown, not only the first one', () => {
  jest.useFakeTimers();
  render(<NotificationProvider><Buttons /></NotificationProvider>);
  for (const message of ['First', 'Second', 'Third']) {
    fireEvent.click(screen.getByText(`Say ${message}`));
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    act(() => { jest.advanceTimersByTime(4000); });
    act(() => { jest.advanceTimersByTime(1000); });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  }
  jest.useRealTimers();
});

const Cart = () => {
  const { notify } = useNotifier();
  return ['Added', 'Only 2 left'].map(message => <button key={message} onClick={() => notify({ message, replace: true })}>{`Tap ${message}`}</button>);
};

test('a cart message takes the place of the one on screen', () => {
  render(<NotificationProvider><Cart /></NotificationProvider>);
  fireEvent.click(screen.getByText('Tap Added'));
  fireEvent.click(screen.getByText('Tap Only 2 left'));
  expect(screen.getByRole('alert')).toHaveTextContent('Only 2 left');
});
