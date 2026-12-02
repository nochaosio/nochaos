package api

import (
	"sync"

	"github.com/nochaosio/nochaos/apps/services/internal/mail"
)

type Mailer interface {
	Send(to, subject, body string) error
}

// SMTPMailer is the platform's SMTP sender (internal/mail), shared with the alerter.
type SMTPMailer = mail.SMTP

func defaultMailFrom(publicURL string) string { return mail.DefaultFrom(publicURL) }

// Account e-mail (verification, resets, invitations, extension notices) goes
// out through a bounded queue: a few senders, each send bounded by
// mail.SendTimeout, so a slow or dead SMTP relay costs at most mailQueueSize
// queued messages, never one goroutine per request. When the queue is full
// the message is dropped and counted (oop_api_mail_dropped_total): every
// message here can be asked for again from the portal.
const (
	mailWorkers   = 4
	mailQueueSize = 256
)

type mailMsg struct{ to, subject, body string }

type mailQueue struct {
	once sync.Once
	ch   chan mailMsg
}

// sendMail queues an e-mail and returns at once.
func (s *Server) sendMail(to, subject, body string) {
	s.mailq.once.Do(func() {
		s.mailq.ch = make(chan mailMsg, mailQueueSize)
		for range mailWorkers {
			go func() {
				for m := range s.mailq.ch {
					s.deliverMail(m)
				}
			}()
		}
	})
	select {
	case s.mailq.ch <- mailMsg{to, subject, body}:
	default:
		s.m.Inc("oop_api_mail_dropped_total")
		s.log.Warn("mail queue full: message dropped", "subject", subject)
	}
}

func (s *Server) deliverMail(m mailMsg) {
	if err := s.mailer.Send(m.to, m.subject, m.body); err != nil {
		s.log.Warn("send mail", "to", m.to, "err", err)
		s.m.Inc("oop_api_mail_errors_total")
		return
	}
	s.m.Inc("oop_api_mail_sent_total")
}
