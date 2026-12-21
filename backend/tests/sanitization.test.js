const { sanitizeString, sanitizeDeep } = require('../src/middleware/sanitize');

describe('Input sanitization', () => {
  describe('sanitizeString', () => {
    it('strips HTML tags', () => {
      expect(sanitizeString('<script>alert("xss")</script>hello')).toBe('hello');
      expect(sanitizeString('foo<div>bar</div>baz')).toBe('foobarbaz');
      expect(sanitizeString('<!-- comment -->text')).toBe('text');
    });

    it('strips control characters', () => {
      expect(sanitizeString('hello\x01\x02world')).toBe('helloworld');
      expect(sanitizeString('foo\x7Fbar')).toBe('foobar');
    });

    it('preserves tab, newline, carriage return', () => {
      expect(sanitizeString('line1\nline2')).toBe('line1\nline2');
      expect(sanitizeString('col1\tcol2')).toBe('col1\tcol2');
      expect(sanitizeString('text\r\n')).toBe('text');
    });

    it('trims whitespace', () => {
      expect(sanitizeString('  hello  ')).toBe('hello');
      expect(sanitizeString('\n\ttext\t\n')).toBe('text');
    });

    it('throws on null bytes', () => {
      expect(() => sanitizeString('hello\x00world')).toThrow('null bytes');
    });

    it('returns non-strings unchanged', () => {
      expect(sanitizeString(123)).toBe(123);
      expect(sanitizeString(null)).toBe(null);
      expect(sanitizeString(undefined)).toBe(undefined);
    });
  });

  describe('sanitizeDeep', () => {
    it('sanitizes nested objects', () => {
      const input = {
        name: '<b>John</b>',
        address: { city: 'NYC\x01', zip: '10001' },
      };
      const output = sanitizeDeep(input);
      expect(output.name).toBe('John');
      expect(output.address.city).toBe('NYC');
      expect(output.address.zip).toBe('10001');
    });

    it('sanitizes arrays', () => {
      const input = ['<script>xss</script>', 'safe', 'text\x02'];
      const output = sanitizeDeep(input);
      expect(output).toEqual(['', 'safe', 'text']);
    });

    it('preserves non-string values', () => {
      const input = { count: 42, active: true, tags: [1, 2, 3] };
      const output = sanitizeDeep(input);
      expect(output).toEqual(input);
    });
  });

  describe('Unicode and legitimate names without corruption', () => {
    it('preserves accented and non-Latin names', () => {
      const names = [
        'José García',
        'François Müller',
        'Nguyễn Thị Hương',
        '山田太郎',
        'محمد عبد الله',
        'Ольга Иванова',
        'Zoë Ångström',
      ];
      for (const name of names) {
        expect(sanitizeString(name)).toBe(name);
      }
    });

    it('preserves emoji and supplementary-plane characters', () => {
      expect(sanitizeString('Vaccine 💉 dose 1')).toBe('Vaccine 💉 dose 1');
      expect(sanitizeString('Family 👨‍👩‍👧‍👦 record')).toBe('Family 👨‍👩‍👧‍👦 record');
    });

    it('preserves legitimate names containing apostrophes, hyphens, and periods', () => {
      const names = ["O'Brien", 'Jean-Luc Picard', 'Dr. A. Smith', 'St. John'];
      for (const name of names) {
        expect(sanitizeString(name)).toBe(name);
      }
    });

    it('preserves legitimate names that contain angle-bracket-like text only when not markup', () => {
      // Plain comparison operators in free text are not markup and must not be silently dropped.
      expect(sanitizeString('Dose < 5 mg')).toBe('Dose < 5 mg');
      expect(sanitizeString('Age > 65')).toBe('Age > 65');
    });
  });

  describe('Control characters are rejected, not silently mutated', () => {
    it('rejects strings containing disallowed control characters', () => {
      expect(() => sanitizeString('hello\x01\x02world')).toThrow();
      expect(() => sanitizeString('foo\x7Fbar')).toThrow();
      expect(() => sanitizeString('bad\x1Bescape')).toThrow();
    });

    it('rejects null bytes', () => {
      expect(() => sanitizeString('hello\x00world')).toThrow('null bytes');
    });

    it('rejects control characters inside nested structures', () => {
      const input = { address: { city: 'NYC\x01' } };
      expect(() => sanitizeDeep(input)).toThrow();
    });
  });

  describe('Markup payloads are rejected rather than silently stripped', () => {
    it('rejects script and tag payloads', () => {
      expect(() => sanitizeString('<script>alert("xss")</script>hello')).toThrow();
      expect(() => sanitizeString('foo<div>bar</div>baz')).toThrow();
      expect(() => sanitizeString('<img src=x onerror=alert(1)>')).toThrow();
    });

    it('rejects markup payloads in nested structures', () => {
      const input = { name: '<b>John</b>' };
      expect(() => sanitizeDeep(input)).toThrow();
    });
  });

  describe('Data-type and context separation', () => {
    it('preserves valid vaccination record data without mutation', () => {
      const record = {
        vaccineName: 'COVID-19 (Pfizer-BioNTech)',
        lotNumber: 'EW0150',
        doseNumber: 2,
        administeredAt: '2024-03-15T10:30:00.000Z',
        notes: 'Patient reported mild soreness; no < 38°C fever.',
      };
      const output = sanitizeDeep(record);
      expect(output).toEqual(record);
    });

    it('preserves valid wallet data without mutation', () => {
      const wallet = {
        walletId: 'wal_1234567890',
        currency: 'USD',
        balance: 1250.5,
        ownerName: 'Nguyễn Thị Hương',
        metadata: { label: 'Primary — savings', active: true },
      };
      const output = sanitizeDeep(wallet);
      expect(output).toEqual(wallet);
    });

    it('preserves valid audit log data without mutation', () => {
      const entry = {
        action: 'VACCINATION_RECORD_CREATED',
        actorId: 'user_42',
        timestamp: '2024-03-15T10:30:00.000Z',
        details: { ip: '192.168.1.10', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' },
      };
      const output = sanitizeDeep(entry);
      expect(output).toEqual(entry);
    });

    it('does not mutate the original input object', () => {
      const input = { name: 'José García', count: 3 };
      const snapshot = JSON.parse(JSON.stringify(input));
      sanitizeDeep(input);
      expect(input).toEqual(snapshot);
    });
  });
});
