import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ProofFields, proofProblem, cleanProofValues } from '../components/payments/ManualPayment';

// As the server sends it after applying the rule to every manual method.
const method = {
  key: 'jazzcash', name: 'JazzCash', referenceFieldId: 'transactionId',
  fields: [
    { id: 'transactionId', label: 'Transaction ID / reference', type: 'text', required: true },
    { id: 'paymentScreenshot', label: 'Payment receipt', type: 'file', required: false },
    { id: 'senderName', label: 'Sender account name', type: 'text', required: true },
  ],
};

describe('manual payment proof', () => {
  test('transaction ID and sender name are enough; the receipt is optional', () => {
    expect(proofProblem(method, { transactionId: 'TID123456', senderName: 'Ali Khan' }, [])).toBe('');
    expect(proofProblem(method, { transactionId: 'TID123456', senderName: 'Ali Khan' }, undefined)).toBe('');
  });

  test('missing transaction ID or sender name gives a clear message', () => {
    expect(proofProblem(method, { senderName: 'Ali Khan' }, [])).toBe('Transaction ID / reference is required.');
    expect(proofProblem(method, { transactionId: 'TID123456' }, [])).toBe('Sender account name is required.');
    expect(proofProblem(method, { transactionId: 'TID123456', senderName: '1' }, [])).toMatch(/sender account name/i);
    expect(proofProblem(method, { transactionId: '12', senderName: 'Ali Khan' }, [])).toMatch(/transaction ID/i);
  });

  test('values sent to the server: reference normalised, sender name trimmed', () => {
    expect(cleanProofValues(method, { transactionId: 'tid 123 456', senderName: '  Ali Khan ' })).toEqual({ transactionId: 'TID123456', senderName: 'Ali Khan' });
  });

  test('the form marks the receipt optional and the two text fields required', () => {
    render(<ProofFields method={method} values={{}} evidence={[]} onValue={() => {}} onEvidence={() => {}} />);
    expect(screen.getByTestId('proof-upload')).toHaveTextContent('Payment receipt (optional)');
    expect(screen.getByTestId('proof-upload')).not.toHaveTextContent('*');
    expect(screen.getByLabelText(/Transaction ID \/ reference \*/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Sender account name \*/)).toBeInTheDocument();
  });

  test('an attached optional receipt can be removed', () => {
    const onEvidence = jest.fn();
    render(<ProofFields method={method} values={{}} evidence={[{ fieldId: 'paymentScreenshot', name: 'r.png' }]} onValue={() => {}} onEvidence={onEvidence} />);
    fireEvent.click(screen.getByTestId('proof-upload-remove'));
    expect(onEvidence).toHaveBeenCalledWith([]);
  });
});
