-- Der Verlauf der Verwaltung liest quer über alle Konten.
CREATE INDEX plays_ended ON plays(ended_at DESC);
