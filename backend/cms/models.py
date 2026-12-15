import secrets
from django.conf import settings
from django.db import models
from .defaults import DEFAULT_BADGE_ROWS, DEFAULT_RESUME


class SiteConfig(models.Model):
    site_title = models.CharField(max_length=200, default='Haldoren — Motion Design Portfolio & CV')
    wordmark = models.CharField(max_length=80, default='HALDOREN')
    handwriting = models.CharField(max_length=120, default='motion-design')
    scroll_hint = models.CharField(max_length=120, default='scroll into the work')

    nav_studio = models.CharField(max_length=60, default='my studio')
    nav_portfolio = models.CharField(max_length=60, default='portfolio')
    nav_resume = models.CharField(max_length=60, default='resume')
    nav_admin = models.CharField(max_length=60, default='admin')

    hero_plate_url = models.CharField(max_length=500, default='/media/plate.webp')
    hero_cutout_url = models.CharField(max_length=500, default='/media/cut.webp')
    badge_image_url = models.CharField(max_length=500, default='/media/badge.webp')
    badge_photo_url = models.CharField(max_length=500, blank=True, default='')
    case_plate_url = models.CharField(max_length=500, default='/media/case-plate.webp')
    transition_video_url = models.CharField(max_length=500, default='/media/transition.mp4')

    badge_title_line1 = models.CharField(max_length=60, default='DESIGNER')
    badge_title_line2 = models.CharField(max_length=60, default='CARD')
    badge_year = models.CharField(max_length=20, default='2026')
    badge_role = models.CharField(max_length=120, default='ART DIRECTOR // DESIGNER')
    badge_rows = models.JSONField(default=list)

    resume = models.JSONField(default=dict)
    updated_at = models.DateTimeField(auto_now=True)

    def to_dict(self):
        return {
            'site_title': self.site_title,
            'wordmark': self.wordmark,
            'handwriting': self.handwriting,
            'scroll_hint': self.scroll_hint,
            'nav_studio': self.nav_studio,
            'nav_portfolio': self.nav_portfolio,
            'nav_resume': self.nav_resume,
            'nav_admin': self.nav_admin,
            'hero_plate_url': self.hero_plate_url,
            'hero_cutout_url': self.hero_cutout_url,
            'badge_image_url': self.badge_image_url,
            'badge_photo_url': self.badge_photo_url,
            'case_plate_url': self.case_plate_url,
            'transition_video_url': self.transition_video_url,
            'badge_title_line1': self.badge_title_line1,
            'badge_title_line2': self.badge_title_line2,
            'badge_year': self.badge_year,
            'badge_role': self.badge_role,
            'badge_rows': self.badge_rows if self.badge_rows else DEFAULT_BADGE_ROWS,
            'resume': self.resume if self.resume else DEFAULT_RESUME,
            'updated_at': self.updated_at.isoformat() if self.updated_at else None,
        }


class PortfolioCase(models.Model):
    order = models.PositiveIntegerField(default=1, db_index=True)
    title = models.CharField(max_length=120)
    client = models.CharField(max_length=120, blank=True, default='')
    category = models.CharField(max_length=120, blank=True, default='')
    year = models.CharField(max_length=20, blank=True, default='2026')
    desc_key = models.CharField(max_length=120, blank=True, default='')
    description = models.TextField(blank=True, default='')
    video_url = models.CharField(max_length=500, default='/media/vell-lookbook.mp4')
    external_link = models.CharField(max_length=500, blank=True, default='')
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['order', 'id']

    def to_dict(self):
        return {
            'id': self.id,
            'order': self.order,
            'title': self.title,
            'client': self.client,
            'category': self.category,
            'year': self.year,
            'rows': [self.client, self.category, self.year],
            'desc_key': self.desc_key,
            'description': self.description,
            'video_url': self.video_url,
            'external_link': self.external_link,
        }


class AdminToken(models.Model):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    key = models.CharField(max_length=96, unique=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    @classmethod
    def issue(cls, user):
        token = secrets.token_urlsafe(48)
        return cls.objects.create(user=user, key=token)
