from django.core.management.base import BaseCommand
from cms.views import ensure_seeded


class Command(BaseCommand):
    help = 'Seed default admin user (admin/123456), site config, resume, and portfolio cases'

    def handle(self, *args, **options):
        ensure_seeded()
        self.stdout.write(self.style.SUCCESS('Seeded portfolio database and default admin account (admin / 123456).'))
