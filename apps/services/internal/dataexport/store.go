package dataexport

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ChanChanged carries the id of an organization whose destination changed,
// so the data-export service reloads at once instead of at the next poll.
const ChanChanged = "oop:data-export:changed"

// Store reads and writes the data_exports table.
type Store struct {
	DB     *pgxpool.Pool
	Cipher *Cipher
}

const cols = `tenant_id, enabled, endpoint, region, bucket, prefix, path_style, use_tls, signals, access_key_id, secret_sealed, updated_at,
	last_success_at, last_error, last_error_at, exported_bytes, exported_objects`

// row is the stored form: the secret still sealed.
type row struct {
	d      Destination
	sealed []byte
	st     Status
}

func scan(r pgx.Row) (row, error) {
	var x row
	var sigs []string
	err := r.Scan(&x.d.TenantID, &x.d.Enabled, &x.d.Endpoint, &x.d.Region, &x.d.Bucket, &x.d.Prefix, &x.d.PathStyle, &x.d.UseTLS,
		&sigs, &x.d.AccessKeyID, &x.sealed, &x.d.UpdatedAt, &x.st.LastSuccessAt, &x.st.LastError, &x.st.LastErrorAt, &x.st.ExportedBytes, &x.st.ExportedObjects)
	for _, s := range sigs {
		x.d.Signals = append(x.d.Signals, Signal(s))
	}
	return x, err
}

// Get returns an organization's destination without its secret (for the
// API), and its status.
func (s *Store) Get(ctx context.Context, tenant string) (Destination, Status, error) {
	x, err := scan(s.DB.QueryRow(ctx, `SELECT `+cols+` FROM data_exports WHERE tenant_id=$1`, tenant))
	if errors.Is(err, pgx.ErrNoRows) {
		return Destination{}, Status{}, ErrNotFound
	}
	return x.d, x.st, err
}

// WithSecret returns the destination with its secret opened.
func (s *Store) WithSecret(ctx context.Context, tenant string) (Destination, error) {
	x, err := scan(s.DB.QueryRow(ctx, `SELECT `+cols+` FROM data_exports WHERE tenant_id=$1`, tenant))
	if errors.Is(err, pgx.ErrNoRows) {
		return Destination{}, ErrNotFound
	}
	if err != nil {
		return Destination{}, err
	}
	x.d.SecretKey, err = s.Cipher.Open(tenant, x.sealed)
	return x.d, err
}

// Put saves a destination. An empty SecretKey keeps the stored one (the
// portal never receives it, so it cannot send it back).
func (s *Store) Put(ctx context.Context, tx pgx.Tx, d Destination) error {
	sigs := make([]string, len(d.Signals))
	for i, sg := range d.Signals {
		sigs[i] = string(sg)
	}
	if d.SecretKey == "" {
		tag, err := tx.Exec(ctx, `UPDATE data_exports SET enabled=$2, endpoint=$3, region=$4, bucket=$5, prefix=$6, path_style=$7, use_tls=$8,
			signals=$9, access_key_id=$10, updated_at=now(), last_error='', last_error_at=NULL WHERE tenant_id=$1`,
			d.TenantID, d.Enabled, d.Endpoint, d.Region, d.Bucket, d.Prefix, d.PathStyle, d.UseTLS, sigs, d.AccessKeyID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return invalid("secret key is required")
		}
		return nil
	}
	sealed, err := s.Cipher.Seal(d.TenantID, d.SecretKey)
	if err != nil {
		return err
	}
	// A new destination starts with a clean status.
	_, err = tx.Exec(ctx, `INSERT INTO data_exports (tenant_id, enabled, endpoint, region, bucket, prefix, path_style, use_tls, signals, access_key_id, secret_sealed)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		ON CONFLICT (tenant_id) DO UPDATE SET enabled=$2, endpoint=$3, region=$4, bucket=$5, prefix=$6, path_style=$7, use_tls=$8,
			signals=$9, access_key_id=$10, secret_sealed=$11, updated_at=now(), last_error='', last_error_at=NULL`,
		d.TenantID, d.Enabled, d.Endpoint, d.Region, d.Bucket, d.Prefix, d.PathStyle, d.UseTLS, sigs, d.AccessKeyID, sealed)
	return err
}

// Delete removes an organization's destination.
func (s *Store) Delete(ctx context.Context, tx pgx.Tx, tenant string) (bool, error) {
	tag, err := tx.Exec(ctx, `DELETE FROM data_exports WHERE tenant_id=$1`, tenant)
	return tag.RowsAffected() > 0, err
}

// Enabled returns every enabled destination with its secret opened. A
// destination whose secret does not open is returned in failed, so the
// caller can show the error instead of silently skipping it.
func (s *Store) Enabled(ctx context.Context) (ok []Destination, failed map[string]error, err error) {
	rows, err := s.DB.Query(ctx, `SELECT `+cols+` FROM data_exports WHERE enabled`)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	failed = map[string]error{}
	for rows.Next() {
		x, err := scan(rows)
		if err != nil {
			return nil, nil, err
		}
		x.d.SecretKey, err = s.Cipher.Open(x.d.TenantID, x.sealed)
		if err != nil {
			failed[x.d.TenantID] = err
			continue
		}
		ok = append(ok, x.d)
	}
	return ok, failed, rows.Err()
}

// Result is what one flush did for one organization.
type Result struct {
	Bytes   int64
	Objects int64
	Err     error
	At      time.Time
}

// Record saves the outcome of a flush. The error text is the S3 error
// (code and message), never a credential: the uploader builds it.
func (s *Store) Record(ctx context.Context, tenant string, r Result) error {
	if r.Err != nil {
		msg := r.Err.Error()
		if len(msg) > 500 {
			msg = msg[:500]
		}
		_, err := s.DB.Exec(ctx, `UPDATE data_exports SET last_error=$2, last_error_at=$3 WHERE tenant_id=$1`, tenant, msg, r.At)
		return err
	}
	_, err := s.DB.Exec(ctx, `UPDATE data_exports SET last_success_at=$2, last_error='', exported_bytes=exported_bytes+$3, exported_objects=exported_objects+$4
		WHERE tenant_id=$1`, tenant, r.At, r.Bytes, r.Objects)
	return err
}
