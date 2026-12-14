const { bills, payments } = require('../data/repositories');

exports.updateFeeBalance = async (req, res) => {
    try {
        const { studentId, amount, type } = req.body; // type can be 'credit' or 'debit'

        const amountNumber = Number(amount);
        if (!Number.isFinite(amountNumber) || amountNumber <= 0) {
            return res.status(400).json({ message: 'Amount must be a positive number.' });
        }

        if (type !== 'credit') {
            if (type === 'debit') {
                return res.status(409).json({ message: 'Use an audited refund or reversal transaction; balances cannot be changed directly.' });
            }
            return res.status(400).json({ message: 'Invalid transaction type.' });
        }

        const payment = await payments.createManualPayment({
            student: studentId,
            amount: amountNumber,
            method: 'fee_balance_credit',
            note: req.body.note || null,
            actorId: req.user.id,
            actorRole: req.user.role,
            reference: req.body.reference || null,
        });

        res.status(201).json({ message: 'Payment recorded and fee balance updated.', payment });

    } catch (error) {
        console.error('Error updating fee balance:', error);
        res.status(error.status || 500).json({ message: error.status ? error.message : 'Server error.' });
    }
};

// Function to get a student's fee balance
exports.getFeeBalance = async (req, res) => {
    try {
        const { studentId } = req.params;

        const bill = await bills.findOne({ studentId });

        if (!bill) {
            return res.status(404).json({ message: 'Bill not found for this student.' });
        }

        res.status(200).json({ message: 'Fee balance retrieved successfully.', bill });

    } catch (error) {
        console.error('Error getting fee balance:', error);
        res.status(500).json({ message: 'Server error.', error: error.message });
    }
};
